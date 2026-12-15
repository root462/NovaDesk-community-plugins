package bridge

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

const responsesWeatherTool = `{"type":"function","name":"weather","parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"],"additionalProperties":false},"strict":true}`

func responseEvents(t *testing.T, text string) []map[string]any {
	t.Helper()
	events := []map[string]any{}
	for _, line := range strings.Split(text, "\n") {
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var event map[string]any
		if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &event); err != nil {
			t.Fatal(err)
		}
		if event["sequence_number"] != float64(len(events)) {
			t.Fatalf("Nonsequential event %+v", event)
		}
		events = append(events, event)
	}
	return events
}
func findResponseEvent(events []map[string]any, kind string) map[string]any {
	for _, event := range events {
		if event["type"] == kind {
			return event
		}
	}
	return nil
}

func TestResponsesTextStreamHasConsistentItemIdentityAndReplay(t *testing.T) {
	s, host, sent := fixture(t, time.Second)
	pending := request(t, context.Background(), host.URL, "/v1/responses", `{"model":"model-a","instructions":"Be concise","input":"Hello","stream":true,"store":false}`, "synthetic-local-key")
	job := take(t, sent)
	if job["payload"].(map[string]any)["text"] != "[developer]\nBe concise\n\n[user]\nHello" {
		t.Fatal("Instructions lost")
	}
	emit(t, s, job["job"].(string), "event", map[string]any{"type": "string", "data": "An", "reasoning_data": "PRIVATE_RAW_REASONING"})
	completeText(t, s, job, "swer")
	got := <-pending
	if got.status != 200 || strings.Contains(got.body, "PRIVATE_RAW_REASONING") || strings.Contains(got.body, "[DONE]") {
		t.Fatalf("Invalid Responses stream %+v", got)
	}
	events := responseEvents(t, got.body)
	first := findResponseEvent(events, "response.created")
	completed := findResponseEvent(events, "response.completed")
	if first == nil || completed == nil {
		t.Fatal("Missing lifecycle events")
	}
	response := completed["response"].(map[string]any)
	if response["id"] != first["response"].(map[string]any)["id"] || response["store"] != false || response["usage"] != nil {
		t.Fatal("Response metadata mismatch")
	}
	output := response["output"].([]any)
	item := output[0].(map[string]any)
	for _, event := range events {
		if id, ok := event["item_id"]; ok && id != item["id"] {
			t.Fatal("Inconsistent item ID")
		}
	}
	if item["content"].([]any)[0].(map[string]any)["text"] != "Answer" {
		t.Fatal("Final text did not reconstruct deltas")
	}
	replay, _ := json.Marshal(map[string]any{"model": "model-a", "input": []any{map[string]any{"role": "user", "content": "Hello"}, item, map[string]any{"role": "user", "content": "Continue"}}})
	pending = request(t, context.Background(), host.URL, "/v1/responses", string(replay), "synthetic-local-key")
	job = take(t, sent)
	if !strings.Contains(job["payload"].(map[string]any)["text"].(string), "[assistant]\nAnswer") {
		t.Fatal("Assistant output replay lost text")
	}
	completeText(t, s, job, "Continued")
	if got := <-pending; got.status != 200 {
		t.Fatalf("Replay failed %+v", got)
	}
}

func TestResponsesFunctionStreamAndStatelessToolResultRoundTrip(t *testing.T) {
	s, host, sent := fixture(t, time.Second)
	pending := request(t, context.Background(), host.URL, "/v1/responses", `{"model":"model-a","input":"Weather?","tools":[`+responsesWeatherTool+`],"tool_choice":{"type":"function","name":"weather"},"stream":true}`, "synthetic-local-key")
	job := take(t, sent)
	completeText(t, s, job, weatherEnvelope)
	got := <-pending
	if got.status != 200 {
		t.Fatalf("Tool stream failed %+v", got)
	}
	events := responseEvents(t, got.body)
	delta := findResponseEvent(events, "response.function_call_arguments.delta")
	done := findResponseEvent(events, "response.function_call_arguments.done")
	completed := findResponseEvent(events, "response.completed")
	if delta == nil || done == nil || completed == nil || delta["delta"] != done["arguments"] {
		t.Fatal("Missing or inconsistent argument events")
	}
	output := completed["response"].(map[string]any)["output"].([]any)
	call := output[0].(map[string]any)
	if call["id"] != delta["item_id"] || call["arguments"] != `{"city":"Suzhou"}` {
		t.Fatal("Function call identity changed")
	}
	metadata := json.RawMessage(`{"type":"reasoning","summary":[],"content":[{"type":"reasoning_text","text":"fixture-replay-metadata"}],"encrypted_content":"fixture-sealed-data"}`)
	replay, _ := json.Marshal(map[string]any{"model": "model-a", "input": []any{map[string]any{"role": "user", "content": "Weather?"}, metadata, call, map[string]any{"type": "function_call_output", "call_id": call["call_id"], "output": "Sunny"}}, "tools": []json.RawMessage{json.RawMessage(responsesWeatherTool)}})
	pending = request(t, context.Background(), host.URL, "/v1/responses", string(replay), "synthetic-local-key")
	job = take(t, sent)
	prompt := job["payload"].(map[string]any)["text"].(string)
	if strings.Contains(prompt, "fixture-replay-metadata") || strings.Contains(prompt, "fixture-sealed-data") {
		t.Fatal("Responses reasoning metadata leaked into the school prompt")
	}
	if !strings.Contains(prompt, call["call_id"].(string)) || !strings.Contains(prompt, "Sunny") {
		t.Fatal("Call ID or result lost")
	}
	completeText(t, s, job, `{"content":"Sunny today.","tool_calls":[]}`)
	if got := <-pending; got.status != 200 || !strings.Contains(got.body, "Sunny today.") {
		t.Fatalf("Tool replay failed %+v", got)
	}
}

func TestResponsesSchemaFailureAndUpstreamFailureNeverComplete(t *testing.T) {
	s, host, sent := fixture(t, time.Second)
	pending := request(t, context.Background(), host.URL, "/v1/responses", `{"model":"model-a","input":"Answer","stream":true,"text":{"format":{"type":"json_schema","name":"answer","strict":true,"schema":{"type":"object","required":["answer"]}}}}`, "synthetic-local-key")
	job := take(t, sent)
	completeText(t, s, job, `{"wrong":42}`)
	if got := <-pending; got.status != 502 || strings.Contains(got.body, "response.completed") {
		t.Fatalf("Invalid schema completed %+v", got)
	}
	pending = request(t, context.Background(), host.URL, "/v1/responses", `{"model":"model-a","input":"Answer","stream":true}`, "synthetic-local-key")
	job = take(t, sent)
	emit(t, s, job["job"].(string), "event", map[string]any{"type": "string", "data": "Partial"})
	emit(t, s, job["job"].(string), "error", "Synthetic school error")
	got := <-pending
	events := responseEvents(t, got.body)
	if got.status != 200 || findResponseEvent(events, "response.failed") == nil || findResponseEvent(events, "response.completed") != nil || findResponseEvent(events, "response.output_text.done") != nil {
		t.Fatalf("Failure claimed completion %+v", got)
	}
}

func TestResponsesRejectStateHostedToolsAndEmptyVisibleOutput(t *testing.T) {
	s, host, sent := fixture(t, time.Second)
	for _, fields := range []string{`"store":true`, `"previous_response_id":"resp_old"`, `"background":true`, `"include":["unknown"]`, `"conversation":"conv_old"`, `"tools":[{"type":"web_search"}]`, `"reasoning":{"summary":"required"}`, `"input":[{"type":"function_call_output","call_id":"unknown","output":"x"}]`} {
		prefix := `{"model":"model-a","input":"Hello",`
		if strings.HasPrefix(fields, `"input"`) {
			prefix = `{"model":"model-a",`
		}
		got := <-request(t, context.Background(), host.URL, "/v1/responses", prefix+fields+`}`, "synthetic-local-key")
		if got.status != 400 {
			t.Fatalf("Unsupported semantics accepted %+v", got)
		}
	}
	select {
	case job := <-sent:
		t.Fatalf("Rejected request reached school %+v", job)
	default:
	}
	pending := request(t, context.Background(), host.URL, "/v1/responses", `{"model":"model-a","input":"Hello","stream":true}`, "synthetic-local-key")
	job := take(t, sent)
	emit(t, s, job["job"].(string), "event", map[string]any{"type": "string", "reasoning_data": "Only reasoning"})
	emit(t, s, job["job"].(string), "done", nil)
	if got := <-pending; got.status != 502 || !strings.Contains(got.body, "missing_result") {
		t.Fatalf("Empty visible output accepted %+v", got)
	}
}

func TestResponsesTokenLimitIsAValidatedCompatibilityField(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, value := range []string{`null`, `1`, `9223372036854775807`} {
			s, _, sent := fixture(t, time.Second)
			body := `{"model":"model-a","input":"Hello","max_output_tokens":` + value + `,"stream":false}`
			if stream {
				body = strings.Replace(body, `"stream":false`, `"stream":true`, 1)
			}
			pending := recordedRequest(s, "/v1/responses", body)
			job := take(t, sent)
			assertTokenLimitsNotForwarded(t, job)
			completeText(t, s, job, "An answer longer than the requested one-token hint")
			got := <-pending
			ignored := "max_output_tokens"
			if value == "null" {
				ignored = ""
			}
			if got.Code != 200 || got.Header().Get("X-XIPU-Ignored-Parameters") != ignored || !strings.Contains(got.Body.String(), "An answer longer") {
				t.Fatalf("Compatibility token limit changed result: %v %s", got.Header(), got.Body)
			}
			var response map[string]any
			if stream {
				completed := findResponseEvent(responseEvents(t, got.Body.String()), "response.completed")
				if completed == nil {
					t.Fatal("Missing completed response")
				}
				response = completed["response"].(map[string]any)
			} else if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if response["status"] != "completed" || response["incomplete_details"] != nil || response["usage"] != nil {
				t.Fatalf("Invented token-limit semantics: %+v", response)
			}
		}
	}
	s, _, sent := fixture(t, time.Second)
	for _, value := range []string{`0`, `-1`, `1.5`, `1.0`, `true`, `"1"`, `[]`, `{}`, `9223372036854775808`} {
		got := <-recordedRequest(s, "/v1/responses", `{"model":"model-a","input":"Hello","max_output_tokens":`+value+`}`)
		if got.Code != 400 {
			t.Fatalf("Invalid token limit accepted: %s", value)
		}
	}
	select {
	case extra := <-sent:
		t.Fatalf("Invalid token limit reached school: %+v", extra)
	default:
	}
}

func TestSchemaPropertyNamesAreNotSchemaKeywords(t *testing.T) {
	schema, err := compileSchema(json.RawMessage(`{"$id":"https://example.invalid/embedded.json","type":"object","properties":{"$ref":{"type":"string"},"$id":{"const":"instance-id"}},"required":["$ref","$id"]}`))
	if err != nil {
		t.Fatal(err)
	}
	value, _ := exactJSON([]byte(`{"$ref":"literal-value","$id":"instance-id"}`))
	if err := schema.Validate(value); err != nil {
		t.Fatal(err)
	}
}

func TestResponsesOptionalCodexFields(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	pending := recordedRequest(s, "/v1/responses", `{"model":"model-a","input":"Hello","stream":true,
		"client_metadata":{"x-codex-turn-metadata":"local-only"},"prompt_cache_key":"private-key","prompt_cache_retention":"24h",
		"include":["reasoning.encrypted_content","output.encrypted_content","message.output_text.logprobs"],
		"reasoning":{"effort":"high","summary":"auto"},"text":{"verbosity":"low","format":{"type":"text"}}}`)
	job := take(t, sent)
	payload := job["payload"].(map[string]any)
	encoded, _ := json.Marshal(payload)
	if payload["thinking"] != "high" || payload["text"] != "Hello" || strings.Contains(string(encoded), "private-key") || strings.Contains(string(encoded), "local-only") {
		t.Fatal("Request hints changed the school payload")
	}
	emit(t, s, job["job"].(string), "event", map[string]any{"type": "string", "data": "Answer", "reasoning_data": "hidden-reasoning"})
	emit(t, s, job["job"].(string), "done", nil)
	got := <-pending
	if got.Code != 200 || strings.Contains(got.Body.String(), "hidden-reasoning") ||
		got.Header().Get("X-XIPU-Ignored-Parameters") != "client_metadata, prompt_cache_key, prompt_cache_retention, include, text.verbosity, reasoning.summary" {
		t.Fatalf("Unexpected hint handling: %d %v", got.Code, got.Header())
	}
	completed := findResponseEvent(responseEvents(t, got.Body.String()), "response.completed")
	output := completed["response"].(map[string]any)["output"].([]any)
	if len(output) != 1 || output[0].(map[string]any)["type"] != "message" {
		t.Fatalf("Unexpected optional output: %v", output)
	}
}

const weatherNamespace = `{"type":"namespace","name":"forecast","description":"Local forecast","tools":[` + responsesWeatherTool + `]}`

func TestResponsesNamespacedCallAndReplay(t *testing.T) {
	for _, stream := range []bool{false, true} {
		s, _, sent := fixture(t, time.Second)
		body, _ := json.Marshal(map[string]any{"model": "model-a", "input": "Weather?", "tools": []json.RawMessage{json.RawMessage(weatherNamespace)},
			"tool_choice": map[string]string{"type": "function", "namespace": "forecast", "name": "weather"}, "stream": stream})
		pending := recordedRequest(s, "/v1/responses", string(body))
		job := take(t, sent)
		prompt := job["payload"].(map[string]any)["text"].(string)
		if !strings.Contains(prompt, "forecast__weather") || !strings.Contains(prompt, "Local forecast") {
			t.Fatal("Namespaced function missing from prompt")
		}
		completeText(t, s, job, strings.Replace(weatherEnvelope, `"weather"`, `"forecast__weather"`, 1))
		got := <-pending
		if got.Code != 200 {
			t.Fatalf("Function call failed: %s", got.Body.String())
		}
		var response map[string]any
		if stream {
			events := responseEvents(t, got.Body.String())
			for _, kind := range []string{"response.output_item.added", "response.output_item.done"} {
				item := findResponseEvent(events, kind)["item"].(map[string]any)
				if item["namespace"] != "forecast" || item["name"] != "weather" {
					t.Fatalf("Wrong %s: %v", kind, item)
				}
			}
			if findResponseEvent(events, "response.function_call_arguments.done")["name"] != "weather" {
				t.Fatal("Flat name in argument event")
			}
			response = findResponseEvent(events, "response.completed")["response"].(map[string]any)
		} else if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		call := response["output"].([]any)[0].(map[string]any)
		if call["name"] != "weather" || call["namespace"] != "forecast" || call["arguments"] != `{"city":"Suzhou"}` {
			t.Fatalf("Invalid qualified call: %v", call)
		}
		// A later turn can replay a tool that is no longer offered.
		body, _ = json.Marshal(map[string]any{"model": "model-a", "input": []any{call, map[string]any{"type": "function_call_output", "call_id": call["call_id"], "output": "Sunny"}}})
		pending = recordedRequest(s, "/v1/responses", string(body))
		job = take(t, sent)
		prompt = job["payload"].(map[string]any)["text"].(string)
		if !strings.Contains(prompt, "forecast__weather") || !strings.Contains(prompt, call["call_id"].(string)) || !strings.Contains(prompt, "Sunny") {
			t.Fatal("Qualified history lost")
		}
		completeText(t, s, job, "Sunny today.")
		if got := <-pending; got.Code != 200 {
			t.Fatal(got.Body.String())
		}
	}
}

func TestResponsesRejectAmbiguousToolsAndInvalidHints(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	for _, fields := range []string{
		`"client_metadata":{"x":null}`, `"client_metadata":{"x":{"nested":true}}`, `"prompt_cache_key":7`, `"prompt_cache_retention":"forever"`,
		`"text":{"verbosity":"all"}`, `"reasoning":{"context":"sealed"}`, `"input":[{"type":"reasoning","encrypted_content":"opaque"}]`,
		`"tools":[{"type":"custom","name":"patch","format":{"type":"grammar"}}]`, `"tools":[{"type":"tool_search","execution":"client"}]`,
		`"tools":[` + weatherNamespace + `,{"type":"function","name":"forecast__weather"}]`,
		`"tools":[` + weatherNamespace + `],"tool_choice":{"type":"function","name":"forecast__weather"}`,
		`"tools":[` + weatherNamespace + `],"input":[{"type":"function_call","name":"forecast__weather","call_id":"x","arguments":"{}"},{"type":"function_call_output","call_id":"x","output":"ok"}]`,
		`"tools":[{"type":"namespace","name":"ns","tools":[{"type":"function","name":"bad","parameters":{"$ref":"https://example.invalid/schema"}}]}]`,
	} {
		input := `"input":"Hello",`
		if strings.Contains(fields, `"input":[`) {
			input = ""
		}
		got := <-recordedRequest(s, "/v1/responses", `{"model":"model-a",`+input+fields+`}`)
		if got.Code != 400 {
			t.Errorf("Expected 400 for %s, got %d", fields, got.Code)
		}
	}
	select {
	case <-sent:
		t.Fatal("Rejected input reached the worker")
	default:
	}
}

const patchGrammar = `{"type":"custom","name":"apply_patch","description":"Edit a synthetic document","format":{"type":"grammar","syntax":"lark","definition":"start: \"example\""}}`

func TestResponsesCodexAutomaticToolChoice(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	body := `{"model":"model-a","stream":true,"input":[
		{"type":"message","id":"m1","role":"developer","content":[{"type":"input_text","text":"Use the available tools."}]},
		{"type":"message","id":"m2","role":"user","content":[{"type":"input_text","text":"Read the sample."}]}],
		"tools":[{"type":"function","name":"exec_command","strict":false,"parameters":{"type":"object","properties":{"cmd":{"type":"string"}},"required":["cmd"]}},
		{"type":"function","name":"write_stdin"},{"type":"function","name":"request_user_input"},` + patchGrammar + `,
		{"type":"function","name":"view_image"},
		{"type":"namespace","name":"collaboration","description":"Collaboration tools","tools":[{"type":"function","name":"wait","strict":false,"parameters":{"type":"object"}}]},
		{"type":"function","name":"get_goal"},{"type":"function","name":"create_goal"},{"type":"function","name":"update_goal"}],
		"tool_choice":"auto","parallel_tool_calls":false,"reasoning":{"effort":"low","summary":"auto"},"store":false,
		"include":["reasoning.encrypted_content"],"prompt_cache_key":"sample-cache","client_metadata":{"tag":"sample-tag"}}`
	pending := recordedRequest(s, "/v1/responses", body)
	job := take(t, sent)
	payload := job["payload"].(map[string]any)
	prompt := payload["text"].(string)
	for _, name := range []string{"exec_command", "write_stdin", "request_user_input", "view_image", "collaboration__wait", "get_goal", "create_goal", "update_goal"} {
		if !strings.Contains(prompt, `"name":"`+name+`"`) {
			t.Errorf("Missing callable function %s", name)
		}
	}
	for _, omitted := range []string{"apply_patch", "Edit a synthetic document", "start:", "sample-cache", "sample-tag"} {
		if strings.Contains(prompt, omitted) {
			t.Errorf("Unexpected %q in worker prompt", omitted)
		}
	}
	completeText(t, s, job, `{"content":null,"tool_calls":[{"name":"exec_command","arguments":{"cmd":"example"}}]}`)
	got := <-pending
	if got.Code != 200 || got.Header().Get("X-XIPU-Unsupported-Tools") != "apply_patch" {
		t.Fatalf("Tool request failed: %d %v %s", got.Code, got.Header(), got.Body)
	}
	completed := findResponseEvent(responseEvents(t, got.Body.String()), "response.completed")
	output := completed["response"].(map[string]any)["output"].([]any)
	if len(output) != 1 {
		t.Fatalf("Unexpected output: %v", output)
	}
	call := output[0].(map[string]any)
	if call["type"] != "function_call" || call["name"] != "exec_command" || call["arguments"] != `{"cmd":"example"}` || call["call_id"] == "" || call["call_id"] == nil {
		t.Fatalf("Unexpected function call: %v", call)
	}

	for _, invalid := range []string{
		`{"content":null,"tool_calls":[{"name":"apply_patch","arguments":{}}]}`,
		`{"content":null,"tool_calls":[{"name":"exec_command","arguments":{"cmd":7}}]}`,
	} {
		pending = recordedRequest(s, "/v1/responses", body)
		completeText(t, s, take(t, sent), invalid)
		got = <-pending
		if got.Code != 502 || !strings.Contains(got.Body.String(), "invalid_generation") || strings.Contains(got.Body.String(), "response.output_item.added") {
			t.Fatalf("Invalid call was emitted: %d %s", got.Code, got.Body)
		}
	}
}

func TestResponsesOnlyOptionalGrammars(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	other := `{"type":"custom","name":"match_text","defer_loading":true,"format":{"type":"grammar","syntax":"regex","definition":"[abc]+"}}`
	body := `{"model":"model-a","input":"Hello","tools":[` + patchGrammar + `,` + other + `]}`
	pending := recordedRequest(s, "/v1/responses", body)
	job := take(t, sent)
	if prompt := job["payload"].(map[string]any)["text"]; prompt != "Hello" {
		t.Fatalf("Unexpected prompt with only custom tools: %v", prompt)
	}
	completeText(t, s, job, "Hello there")
	got := <-pending
	if got.Code != 200 || got.Header().Get("X-XIPU-Unsupported-Tools") != "apply_patch, match_text" || !strings.Contains(got.Body.String(), "Hello there") || strings.Contains(got.Body.String(), "call_id") {
		t.Fatalf("Unexpected grammar-only response: %d %v %s", got.Code, got.Header(), got.Body)
	}
}

func TestResponsesUnsupportedToolSemanticsFailBeforeDispatch(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	mixed := `"tools":[` + patchGrammar + `,` + responsesWeatherTool + `]`
	for _, fields := range []string{
		mixed + `,"tool_choice":"required"`,
		mixed + `,"tool_choice":{"type":"custom","name":"apply_patch"}`,
		mixed + `,"tool_choice":{"type":"function","name":"apply_patch"}`,
		mixed + `,"tool_choice":{"type":"function","name":"weather"}`,
		mixed + `,"tool_choice":"none"`,
		`"tools":[` + patchGrammar + `,{"type":"function","name":"apply_patch"}]`,
		`"tools":[` + patchGrammar + `,` + patchGrammar + `]`,
		`"tools":[{"type":"namespace","name":"edits","tools":[` + patchGrammar + `]}]`,
		`"tools":[{"type":"custom","name":"patch","format":{"type":"grammar","syntax":"unknown","definition":"x"}}]`,
		`"input":[{"type":"custom_tool_call","call_id":"c1","name":"apply_patch","input":"example"}]`,
		`"input":[{"type":"custom_tool_call_output","call_id":"c1","output":"example"}]`,
		`"input":[{"type":"tool_search_output","call_id":"c1","tools":[]}]`,
	} {
		input := `"input":"Hello",`
		if strings.HasPrefix(fields, `"input"`) {
			input = ""
		}
		got := <-recordedRequest(s, "/v1/responses", `{`+input+fields+`}`)
		if got.Code != 400 || got.Header().Get("X-XIPU-Unsupported-Tools") != "" {
			t.Errorf("Expected request error for %s, got %d %v", fields, got.Code, got.Header())
		}
	}
	select {
	case <-sent:
		t.Fatal("Unsupported tool request reached the worker")
	default:
	}
}

func TestResponsesNullInputNeverDispatchesInstructions(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	got := <-recordedRequest(s, "/v1/responses", `{"model":"model-a","instructions":"Please reply","input":null}`)
	if got.Code != 400 || !strings.Contains(got.Body.String(), `"param":"input"`) || len(sent) != 0 {
		t.Fatalf("Null input dispatched or returned the wrong error: %d %s", got.Code, got.Body)
	}
}

func TestResponsesMetadataRoundTrip(t *testing.T) {
	key, value := strings.Repeat("界", 64), strings.Repeat("猫", 512)
	for _, stream := range []bool{false, true} {
		s, _, sent := fixture(t, time.Second)
		body, _ := json.Marshal(map[string]any{"model": "model-a", "input": "Hello", "metadata": map[string]string{key: value}, "stream": stream})
		pending := recordedRequest(s, "/v1/responses", string(body))
		job := take(t, sent)
		payload, _ := json.Marshal(job["payload"])
		if strings.Contains(string(payload), key) || strings.Contains(string(payload), value) {
			t.Fatal("Local response metadata was sent to the worker")
		}
		completeText(t, s, job, "Hello!")
		got := <-pending
		if got.Code != 200 {
			t.Fatal(got.Body.String())
		}
		check := func(response map[string]any) {
			t.Helper()
			fields, ok := response["metadata"].(map[string]any)
			if !ok || len(fields) != 1 || fields[key] != value {
				t.Fatal("Metadata did not round-trip")
			}
		}
		if stream {
			events := responseEvents(t, got.Body.String())
			for _, kind := range []string{"response.created", "response.in_progress", "response.completed"} {
				check(findResponseEvent(events, kind)["response"].(map[string]any))
			}
		} else {
			var response map[string]any
			if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			check(response)
		}
	}
}

func TestResponsesInvalidMetadataNeverDispatches(t *testing.T) {
	s, _, sent := fixture(t, time.Second)
	tooMany := map[string]string{}
	for i := range 17 {
		tooMany[string(rune('A'+i))] = ""
	}
	for _, invalid := range []any{[]string{}, map[string]any{"n": nil}, map[string]any{"n": 7}, tooMany,
		map[string]string{strings.Repeat("x", 65): ""}, map[string]string{"k": strings.Repeat("界", 513)}} {
		body, _ := json.Marshal(map[string]any{"model": "model-a", "input": "Hello", "metadata": invalid})
		got := <-recordedRequest(s, "/v1/responses", string(body))
		if got.Code != 400 || !strings.Contains(got.Body.String(), `"param":"metadata"`) || len(sent) != 0 {
			t.Fatalf("Bad metadata dispatched or returned the wrong error: %d %s", got.Code, got.Body)
		}
	}
}
