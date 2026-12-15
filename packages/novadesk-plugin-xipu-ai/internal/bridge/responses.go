package bridge

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"
)

type responsesRequest struct {
	Model          *string            `json:"model"`
	Input          json.RawMessage    `json:"input"`
	Instructions   string             `json:"instructions"`
	Stream         bool               `json:"stream"`
	Store          *bool              `json:"store"`
	Background     bool               `json:"background"`
	Previous       json.RawMessage    `json:"previous_response_id"`
	Tools          []json.RawMessage  `json:"tools"`
	ToolChoice     json.RawMessage    `json:"tool_choice"`
	Parallel       *bool              `json:"parallel_tool_calls"`
	Text           json.RawMessage    `json:"text"`
	Reasoning      json.RawMessage    `json:"reasoning"`
	Online         json.RawMessage    `json:"online"`
	Include        []string           `json:"include"`
	Truncation     string             `json:"truncation"`
	MaxOutput      *int64             `json:"max_output_tokens"`
	Metadata       json.RawMessage    `json:"metadata"`
	ClientMetadata map[string]*string `json:"client_metadata"`
	CacheKey       *string            `json:"prompt_cache_key"`
	CacheRetention *string            `json:"prompt_cache_retention"`
}

type responseFunctionName struct {
	Name      string `json:"name"`
	Namespace string `json:"namespace,omitempty"`
}

// Keep the wire identity even when two distinct namespace/name pairs would flatten alike.
type responseNames map[string]responseFunctionName

func (names responseNames) register(fn responseFunctionName) (string, error) {
	flat := fn.Name
	if fn.Namespace != "" {
		if !validName(fn.Namespace) || !validName(fn.Name) {
			return "", errors.New("Invalid namespaced function name")
		}
		flat = fn.Namespace + "__" + fn.Name
	}
	if !validName(flat) {
		return "", errors.New("Function name must fit the 64-character function identifier limit")
	}
	if previous, exists := names[flat]; exists && previous != fn {
		return "", errors.New("Ambiguous flattened function name: " + flat)
	}
	names[flat] = fn
	return flat, nil
}

func (names responseNames) parseTools(body responsesRequest, omitted *[]string) (toolPolicy, error) {
	if len(body.Tools) > 128 {
		return toolPolicy{}, errors.New("At most 128 function tools are supported")
	}
	var flat []json.RawMessage
	var choiceMode string
	auto := len(body.ToolChoice) == 0 || string(body.ToolChoice) == "null" ||
		(json.Unmarshal(body.ToolChoice, &choiceMode) == nil && choiceMode == "auto")
	descriptionBudget := 24 << 20
	for _, raw := range body.Tools {
		var group struct {
			Type        string            `json:"type"`
			Name        string            `json:"name"`
			Description string            `json:"description"`
			Tools       []json.RawMessage `json:"tools"`
		}
		if err := json.Unmarshal(raw, &group); err != nil {
			return toolPolicy{}, err
		}
		switch group.Type {
		case "custom":
			if !auto {
				return toolPolicy{}, atParameter(errors.New("Custom tools can only be omitted with automatic tool choice"), "tool_choice")
			}
			if err := checkOptionalGrammar(raw); err != nil {
				return toolPolicy{}, err
			}
			if slices.Contains(*omitted, group.Name) {
				return toolPolicy{}, errors.New("Duplicate custom tool name: " + group.Name)
			}
			*omitted = append(*omitted, group.Name)
		case "function":
			if _, err := names.register(responseFunctionName{Name: group.Name}); err != nil {
				return toolPolicy{}, err
			}
			flat = append(flat, raw)
		case "namespace":
			if err := decodeObject(raw, &group, "type", "name", "description", "tools"); err != nil {
				return toolPolicy{}, err
			}
			if !validName(group.Name) || len(group.Tools) == 0 {
				return toolPolicy{}, errors.New("A tool namespace requires a valid name and function members")
			}
			if len(flat)+len(group.Tools) > 128 {
				return toolPolicy{}, errors.New("At most 128 function tools are supported")
			}
			if len(group.Description) > descriptionBudget/len(group.Tools) {
				return toolPolicy{}, errors.New("Expanded namespace descriptions exceed the request size limit")
			}
			descriptionBudget -= len(group.Description) * len(group.Tools)
			for _, child := range group.Tools {
				var fn struct {
					Type        string          `json:"type"`
					Name        string          `json:"name"`
					Description string          `json:"description,omitempty"`
					Parameters  json.RawMessage `json:"parameters,omitempty"`
					Strict      *bool           `json:"strict,omitempty"`
				}
				if err := decodeObject(child, &fn, "type", "name", "description", "parameters", "strict"); err != nil {
					return toolPolicy{}, err
				}
				if fn.Type != "function" {
					return toolPolicy{}, errors.New("Only ordinary function members are supported in tool namespaces")
				}
				if len(fn.Parameters) > 64<<10 {
					return toolPolicy{}, errors.New("Function schema exceeds 64 KiB")
				}
				name, err := names.register(responseFunctionName{Name: fn.Name, Namespace: group.Name})
				if err != nil {
					return toolPolicy{}, err
				}
				fn.Name = name
				if group.Description != "" {
					fn.Description = strings.TrimSpace(group.Description + "\n" + fn.Description)
				}
				encoded, err := json.Marshal(fn)
				if err != nil {
					return toolPolicy{}, err
				}
				flat = append(flat, encoded)
			}
		default:
			return toolPolicy{}, errors.New("Only function tools and namespaces of ordinary functions are supported")
		}
	}
	for _, name := range *omitted {
		if _, exists := names[name]; exists {
			return toolPolicy{}, errors.New("Custom tool name conflicts with a callable function: " + name)
		}
	}
	choice := body.ToolChoice
	var selected struct {
		Type string `json:"type"`
		responseFunctionName
	}
	if json.Unmarshal(choice, &selected) == nil && selected.Type == "function" {
		if err := decodeObject(choice, &selected, "type", "name", "namespace"); err != nil {
			return toolPolicy{}, atParameter(err, "tool_choice")
		}
		name, err := names.register(selected.responseFunctionName)
		if err != nil {
			return toolPolicy{}, atParameter(err, "tool_choice")
		}
		choice, _ = json.Marshal(map[string]string{"type": "function", "name": name})
	}
	return parseTools(flat, choice, body.Parallel, true)
}

// Validate the declaration shape only. Omitted grammars never enter the school's function protocol.
func checkOptionalGrammar(raw json.RawMessage) error {
	var tool struct {
		Type         string          `json:"type"`
		Name         string          `json:"name"`
		Description  string          `json:"description"`
		Format       json.RawMessage `json:"format"`
		DeferLoading *bool           `json:"defer_loading"`
	}
	if err := decodeObject(raw, &tool, "type", "name", "description", "format", "defer_loading"); err != nil {
		return err
	}
	var format struct {
		Type       string `json:"type"`
		Syntax     string `json:"syntax"`
		Definition string `json:"definition"`
	}
	if !validName(tool.Name) || decodeObject(tool.Format, &format, "type", "syntax", "definition") != nil ||
		format.Type != "grammar" || (format.Syntax != "lark" && format.Syntax != "regex") || strings.TrimSpace(format.Definition) == "" {
		return errors.New("Only named custom tools with a grammar format can be omitted")
	}
	return nil
}

func responseMessages(input json.RawMessage, instructions string, names responseNames) ([]message, error) {
	messages := []message{}
	if instructions != "" {
		raw, _ := json.Marshal(instructions)
		messages = append(messages, message{Role: "developer", Content: raw})
	}
	var text *string
	if json.Unmarshal(input, &text) == nil && text != nil {
		messages = append(messages, message{Role: "user", Content: input})
		return messages, nil
	}
	var items []json.RawMessage
	if json.Unmarshal(input, &items) != nil || len(items) == 0 {
		return nil, errors.New("Input must be text or a nonempty array of messages and function items")
	}
	for index, raw := range items {
		var item struct {
			Type    string          `json:"type"`
			Role    string          `json:"role"`
			Content json.RawMessage `json:"content"`
			ID      string          `json:"id"`
			Status  string          `json:"status"`
			responseFunctionName
			Arguments string          `json:"arguments"`
			CallID    string          `json:"call_id"`
			Output    json.RawMessage `json:"output"`
		}
		if err := json.Unmarshal(raw, &item); err != nil {
			return nil, errors.New("Invalid input item")
		}
		switch item.Type {
		case "", "message":
			if err := decodeObject(raw, &item, "type", "role", "content", "id", "status"); err != nil {
				return nil, err
			}
			if item.Role != "user" && item.Role != "assistant" && item.Role != "system" && item.Role != "developer" {
				return nil, errors.New("Unsupported input message role")
			}
			messages = append(messages, message{Role: item.Role, Content: item.Content, contentPath: fmt.Sprintf("input[%d].content", index)})
		case "reasoning":
			// NovaDesk can add reasoning metadata ahead of a DeepSeek tool call. Only visible history belongs in the school prompt.
			var metadata struct {
				ID        string            `json:"id"`
				Status    string            `json:"status"`
				Summary   []json.RawMessage `json:"summary"`
				Content   []json.RawMessage `json:"content"`
				Encrypted string            `json:"encrypted_content"`
			}
			if err := decodeObject(raw, &metadata, "type", "id", "status", "summary", "content", "encrypted_content"); err != nil {
				return nil, err
			}
		case "function_call":
			if err := decodeObject(raw, &item, "type", "id", "status", "name", "namespace", "arguments", "call_id"); err != nil {
				return nil, err
			}
			name, err := names.register(item.responseFunctionName)
			if err != nil {
				return nil, err
			}
			call := toolCall{ID: item.CallID, Type: "function", Function: functionCall{Name: name, Arguments: item.Arguments}}
			if len(messages) > 0 && messages[len(messages)-1].Role == "assistant" && len(messages[len(messages)-1].ToolCalls) > 0 {
				messages[len(messages)-1].ToolCalls = append(messages[len(messages)-1].ToolCalls, call)
			} else {
				messages = append(messages, message{Role: "assistant", ToolCalls: []toolCall{call}})
			}
		case "function_call_output":
			if err := decodeObject(raw, &item, "type", "id", "status", "call_id", "output"); err != nil {
				return nil, err
			}
			messages = append(messages, message{Role: "tool", ToolCallID: item.CallID, Content: item.Output, contentPath: fmt.Sprintf("input[%d].output", index)})
		default:
			return nil, errors.New("Unsupported Responses input item type")
		}
	}
	return messages, nil
}

func parseResponseMetadata(raw json.RawMessage) (map[string]*string, error) {
	values := map[string]*string{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &values); err != nil {
			return nil, errors.New("Metadata must be an object with string values")
		}
	}
	if len(values) > 16 {
		return nil, errors.New("Metadata accepts at most 16 entries")
	}
	for key, value := range values {
		if utf8.RuneCountInString(key) > 64 || value == nil || utf8.RuneCountInString(*value) > 512 {
			return nil, errors.New("Metadata keys must be at most 64 characters and values must be strings of at most 512 characters")
		}
	}
	return values, nil
}

func (s *Server) responses(w http.ResponseWriter, r *http.Request) {
	var body responsesRequest
	if err := readRequest(w, r, &body, "model", "input", "instructions", "stream", "store", "background", "previous_response_id", "tools", "tool_choice", "parallel_tool_calls", "text", "reasoning", "online", "include", "truncation", "max_output_tokens", "metadata", "client_metadata", "prompt_cache_key", "prompt_cache_retention"); err != nil {
		requestError(w, "invalid_request", err)
		return
	}
	ignored, err := ignoredTokenLimits(tokenLimit{"max_output_tokens", body.MaxOutput})
	if err != nil {
		requestError(w, "invalid_request", err)
		return
	}
	for _, option := range []struct {
		name        string
		unsupported bool
	}{
		{"store", body.Store != nil && *body.Store}, {"background", body.Background},
		{"previous_response_id", len(body.Previous) > 0 && string(body.Previous) != "null"},
		{"truncation", body.Truncation != "" && body.Truncation != "disabled"},
	} {
		if option.unsupported {
			requestError(w, "unsupported_parameter", atParameter(errors.New("Unsupported option for stateless Responses: "+option.name), option.name))
			return
		}
	}
	metadata, err := parseResponseMetadata(body.Metadata)
	if err != nil {
		requestError(w, "invalid_request", atParameter(err, "metadata"))
		return
	}
	var hints []string
	if ignored != "" {
		hints = append(hints, ignored)
	}
	if body.ClientMetadata != nil {
		for _, value := range body.ClientMetadata {
			if value == nil {
				requestError(w, "invalid_request", atParameter(errors.New("Client metadata values must be strings"), "client_metadata"))
				return
			}
		}
		hints = append(hints, "client_metadata")
	}
	if body.CacheKey != nil {
		hints = append(hints, "prompt_cache_key")
	}
	if body.CacheRetention != nil {
		if *body.CacheRetention != "in-memory" && *body.CacheRetention != "24h" {
			requestError(w, "invalid_request", atParameter(errors.New("Invalid prompt cache retention"), "prompt_cache_retention"))
			return
		}
		hints = append(hints, "prompt_cache_retention")
	}
	for _, field := range body.Include {
		switch field {
		case "reasoning.encrypted_content", "output.encrypted_content", "message.output_text.logprobs":
		default:
			requestError(w, "unsupported_parameter", atParameter(errors.New("Unsupported optional output field"), "include"))
			return
		}
	}
	if len(body.Include) > 0 {
		hints = append(hints, "include")
	}
	names := responseNames{}
	var omitted []string
	tools, err := names.parseTools(body, &omitted)
	if err != nil {
		requestError(w, "invalid_request", atParameter(err, "tools"))
		return
	}
	messages, err := responseMessages(body.Input, body.Instructions, names)
	if err != nil {
		requestError(w, "invalid_request", atParameter(err, "input"))
		return
	}
	var text struct {
		Format    json.RawMessage `json:"format"`
		Verbosity *string         `json:"verbosity"`
	}
	if len(body.Text) > 0 && string(body.Text) != "null" {
		if err := decodeObject(body.Text, &text, "format", "verbosity"); err != nil {
			requestError(w, "invalid_request", atParameter(err, "text"))
			return
		}
	}
	if text.Verbosity != nil {
		if !slices.Contains([]string{"low", "medium", "high"}, *text.Verbosity) {
			requestError(w, "invalid_request", atParameter(errors.New("Invalid text verbosity"), "text.verbosity"))
			return
		}
		hints = append(hints, "text.verbosity")
	}
	format, err := parseFormat(text.Format, true)
	if err != nil {
		requestError(w, "invalid_request", atParameter(err, "text.format"))
		return
	}
	var reasoning struct {
		Effort  *string `json:"effort"`
		Summary *string `json:"summary"`
	}
	if len(body.Reasoning) > 0 && string(body.Reasoning) != "null" {
		if err := decodeObject(body.Reasoning, &reasoning, "effort", "summary"); err != nil {
			requestError(w, "unsupported_parameter", atParameter(err, "reasoning"))
			return
		}
	}
	if reasoning.Summary != nil {
		if !slices.Contains([]string{"auto", "concise", "detailed", "none"}, *reasoning.Summary) {
			requestError(w, "invalid_request", atParameter(errors.New("Invalid reasoning summary preference"), "reasoning.summary"))
			return
		}
		hints = append(hints, "reasoning.summary")
	}
	generation := generationRequest{model: body.Model, messages: messages, stream: body.Stream, effort: reasoning.Effort, online: body.Online, tools: tools, format: format}
	if err := generation.prepare(); err != nil {
		requestError(w, "invalid_request", atParameter(err, "input"))
		return
	}
	if len(hints) != 0 {
		w.Header().Set("X-XIPU-Ignored-Parameters", strings.Join(hints, ", "))
	}
	if len(omitted) != 0 {
		w.Header().Set("X-XIPU-Unsupported-Tools", strings.Join(omitted, ", "))
	}
	s.generate(w, r, generation, &responsesOutput{writer: w, parallel: tools.parallel, names: names, metadata: metadata})
}

type responsesOutput struct {
	writer               http.ResponseWriter
	id, messageID, model string
	created              int64
	sequence             int
	messageAdded         bool
	text                 strings.Builder
	parallel             bool
	names                responseNames
	metadata             map[string]*string
}

func (o *responsesOutput) initialize(id, model string, created int64) {
	o.id = "resp_" + id
	o.messageID = "msg_" + id
	o.model = model
	o.created = created
}
func responseText(text string) map[string]any {
	return map[string]any{"type": "output_text", "text": text, "annotations": []any{}, "logprobs": []any{}}
}
func (o *responsesOutput) message(text, status string) map[string]any {
	return map[string]any{"id": o.messageID, "type": "message", "status": status, "role": "assistant", "content": []any{responseText(text)}}
}
func (o *responsesOutput) responseCall(call toolCall, status string) map[string]any {
	item := map[string]any{"id": "fc_" + call.ID, "type": "function_call", "status": status, "call_id": call.ID, "name": call.Function.Name, "arguments": call.Function.Arguments}
	if fn := o.names[call.Function.Name]; fn.Namespace != "" {
		item["namespace"], item["name"] = fn.Namespace, fn.Name
	}
	return item
}
func (o *responsesOutput) response(result generationResult, status string, failure any) map[string]any {
	output := []any{}
	itemStatus := "completed"
	if status == "failed" {
		itemStatus = "incomplete"
	}
	if result.content != "" {
		output = append(output, o.message(result.content, itemStatus))
	}
	for _, call := range result.calls {
		output = append(output, o.responseCall(call, itemStatus))
	}
	return map[string]any{"id": o.id, "object": "response", "created_at": o.created, "status": status, "error": failure, "incomplete_details": nil, "model": o.model, "output": output, "store": false, "usage": nil, "parallel_tool_calls": o.parallel, "metadata": o.metadata}
}
func (o *responsesOutput) event(kind string, fields map[string]any) error {
	fields["type"] = kind
	fields["sequence_number"] = o.sequence
	o.sequence++
	return writeSSE(o.writer, kind, fields)
}
func (o *responsesOutput) start(id, model string, created int64) error {
	o.initialize(id, model, created)
	response := o.response(generationResult{}, "in_progress", nil)
	if err := o.event("response.created", map[string]any{"response": response}); err != nil {
		return err
	}
	return o.event("response.in_progress", map[string]any{"response": response})
}
func (o *responsesOutput) delta(part pieces) error {
	// School reasoning is raw text, not a Responses reasoning summary or encrypted state.
	if part.content == "" {
		return nil
	}
	if !o.messageAdded {
		o.messageAdded = true
		item := map[string]any{"id": o.messageID, "type": "message", "status": "in_progress", "role": "assistant", "content": []any{}}
		if err := o.event("response.output_item.added", map[string]any{"output_index": 0, "item": item}); err != nil {
			return err
		}
		if err := o.event("response.content_part.added", map[string]any{"item_id": o.messageID, "output_index": 0, "content_index": 0, "part": responseText("")}); err != nil {
			return err
		}
	}
	o.text.WriteString(part.content)
	return o.event("response.output_text.delta", map[string]any{"item_id": o.messageID, "output_index": 0, "content_index": 0, "delta": part.content, "logprobs": []any{}})
}
func (o *responsesOutput) finish(result generationResult) error {
	index := 0
	if o.messageAdded {
		if err := o.event("response.output_text.done", map[string]any{"item_id": o.messageID, "output_index": 0, "content_index": 0, "text": result.content, "logprobs": []any{}}); err != nil {
			return err
		}
		if err := o.event("response.content_part.done", map[string]any{"item_id": o.messageID, "output_index": 0, "content_index": 0, "part": responseText(result.content)}); err != nil {
			return err
		}
		if err := o.event("response.output_item.done", map[string]any{"output_index": 0, "item": o.message(result.content, "completed")}); err != nil {
			return err
		}
		index++
	}
	for _, call := range result.calls {
		item := o.responseCall(call, "in_progress")
		item["arguments"] = ""
		if err := o.event("response.output_item.added", map[string]any{"output_index": index, "item": item}); err != nil {
			return err
		}
		fields := map[string]any{"item_id": "fc_" + call.ID, "output_index": index, "delta": call.Function.Arguments}
		if err := o.event("response.function_call_arguments.delta", fields); err != nil {
			return err
		}
		if err := o.event("response.function_call_arguments.done", map[string]any{"item_id": item["id"], "output_index": index, "name": item["name"], "arguments": call.Function.Arguments}); err != nil {
			return err
		}
		if err := o.event("response.output_item.done", map[string]any{"output_index": index, "item": o.responseCall(call, "completed")}); err != nil {
			return err
		}
		index++
	}
	return o.event("response.completed", map[string]any{"response": o.response(result, "completed", nil)})
}
func (o *responsesOutput) fail(err error) {
	o.event("response.failed", map[string]any{"response": o.response(generationResult{content: o.text.String()}, "failed", errorDetails(err))})
}
