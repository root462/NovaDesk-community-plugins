import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest } from '../index.js';

const sol = 'codex/gpt-6.2-sol';
const astra = 'codex/gpt-6.2-astra';
const context = {
  protocol: 'responses',
  agent: 'codex',
  model: sol,
  options: {
    agents: ['codex', 'alma'],
    models: { [sol]: 'ultrafast', [astra]: 'fast' },
  },
};

const agentModels = {
  alma: { [sol]: 'fast' },
  openclaw: { [sol]: 'fast' },
};
const overrideOptions = { ...context.options, agentModels };
const wildcardOptions = { ...context.options, agents: ['*'] };

const matches = [
  ['direct request uses the immediate agent', {}, 'ultrafast'],
  ['forwarded request uses the origin agent and aliases fast', {
    agent: 'novadesk',
    caller: { agent: 'alma' },
    model: astra,
  }, 'priority'],
  ['shared wildcard alongside a named agent includes an unlisted agent', {
    agent: 'other', options: { ...wildcardOptions, agents: ['codex', '*'] },
  }, 'ultrafast'],
  ['shared wildcard accepts a forwarded origin without an immediate agent', {
    agent: undefined, caller: { agent: 'other' }, model: astra, options: wildcardOptions,
  }, 'priority'],
  ['exact forwarded origin override takes precedence over the shared wildcard', {
    caller: { agent: 'alma' }, options: { ...wildcardOptions, agentModels },
  }, 'priority'],
  ['wildcard strings in mapping keys only match literally', {
    agent: '*', model: '*', options: { agentModels: { '*': { '*': 'fast' } } },
  }, 'priority'],
  ['explicit priority is accepted', {
    options: { agents: ['codex'], models: { [sol]: 'priority' } },
  }, 'priority'],
  ['agent override replaces the shared tier', {
    agent: 'alma',
    options: overrideOptions,
  }, 'priority'],
  ['agent override works outside the shared allowlist', {
    agent: 'openclaw',
    options: overrideOptions,
  }, 'priority'],
  ['agent override works without shared rules', {
    agent: 'openclaw',
    options: { agentModels },
  }, 'priority'],
  ['agent override applies only to the exact model', {
    agent: 'alma',
    options: { ...overrideOptions, agentModels: { alma: { [astra]: 'passthrough' } } },
  }, 'ultrafast'],
  ['agent override applies only to the exact agent', {
    options: overrideOptions,
  }, 'ultrafast'],
  ['agent override uses the forwarded origin instead of the immediate agent', {
    agent: 'codex',
    caller: { agent: 'alma' },
    options: overrideOptions,
  }, 'priority'],
  ['standalone agent override works when forwarded', {
    agent: 'novadesk',
    caller: { agent: 'openclaw' },
    options: { agentModels },
  }, 'priority'],
  ['null caller agent falls back to the immediate agent for overrides', {
    agent: 'alma',
    caller: { agent: null },
    options: overrideOptions,
  }, 'priority'],
  ['agent override accepts explicit priority', {
    agent: 'alma',
    options: { agentModels: { alma: { [sol]: 'priority' } } },
  }, 'priority'],
  ['agent override accepts ultrafast', {
    agent: 'alma',
    options: { agentModels: { alma: { [sol]: 'ultrafast' } } },
  }, 'ultrafast'],
  ['inherited agent override falls back to the shared rule', {
    agent: 'alma',
    options: { ...context.options, agentModels: Object.create(agentModels) },
  }, 'ultrafast'],
  ['inherited model override falls back to the shared rule', {
    agent: 'alma',
    options: {
      ...context.options,
      agentModels: { alma: Object.create({ [sol]: 'passthrough' }) },
    },
  }, 'ultrafast'],
  ['inherited agentModels option falls back to the shared rule', {
    agent: 'alma',
    options: Object.assign(Object.create({ agentModels }), context.options),
  }, 'ultrafast'],
];

for (const [name, malformed] of [
  ['null', null],
  ['undefined', undefined],
  ['string', 'fast'],
  ['number', 42],
  ['function', () => {}],
  ['array with named entries', Object.assign([], { alma: agentModels.alma })],
]) {
  matches.push([`${name} agentModels falls back to the shared rule`, {
    agent: 'alma',
    options: { ...context.options, agentModels: malformed },
  }, 'ultrafast']);
}

for (const [name, malformed] of [
  ['null', null],
  ['undefined', undefined],
  ['string', 'fast'],
  ['number', 42],
  ['function', () => {}],
  ['array with named entries', Object.assign([], { [sol]: 'fast' })],
]) {
  matches.push([`${name} agent model map falls back to the shared rule`, {
    agent: 'alma',
    options: { ...context.options, agentModels: { alma: malformed } },
  }, 'ultrafast']);
}

for (const [name, overrides, tier] of matches) {
  test(name, () => {
    const body = { model: 'different-body-model', input: 'hello', service_tier: 'default' };
    assert.deepEqual(onRequest(body, { ...context, ...overrides }), {
      model: 'different-body-model',
      input: 'hello',
      service_tier: tier,
    });
  });
}

const passthrough = [
  ['non-Responses request with the shared wildcard', {
    protocol: 'chat', options: wildcardOptions,
  }],
  ['shared wildcard with no origin agent', {
    agent: undefined, options: wildcardOptions,
  }],
  ['shared wildcard with a non-string forwarded origin', {
    caller: { agent: 42 }, options: wildcardOptions,
  }],
  ['shared wildcard with an empty forwarded origin', {
    caller: { agent: '' }, options: wildcardOptions,
  }],
  ['shared wildcard with a listed body model and an unlisted context model', {
    model: 'codex/gpt-6.2-Sol', options: wildcardOptions,
  }],
  ['shared wildcard with an inherited model rule', {
    options: { ...wildcardOptions, models: Object.create({ [sol]: 'priority' }) },
  }],
  ['star in the shared model map does not match other models', {
    options: { ...wildcardOptions, models: { '*': 'priority' } },
  }],
  ['star in the agent override map does not match other agents', {
    options: { agentModels: { '*': { [sol]: 'priority' } } },
  }],
  ['star in the per-agent model map does not match other models', {
    options: { agentModels: { codex: { '*': 'priority' } } },
  }],
  ['partial star in the shared agents list does not match other agents', {
    options: { ...context.options, agents: ['cod*'] },
  }],
  ['bare star is not a shared agents array', {
    options: { ...context.options, agents: '*' },
  }],
  ['explicit passthrough override blocks the shared wildcard', {
    options: { ...wildcardOptions, agentModels: { codex: { [sol]: 'passthrough' } } },
  }],
  ['invalid explicit override blocks the shared wildcard', {
    options: { ...wildcardOptions, agentModels: { codex: { [sol]: null } } },
  }],
  ['non-Responses request', { protocol: 'chat' }],
  ['non-Responses request with an exact agent override', {
    protocol: 'chat', agent: 'alma', options: overrideOptions,
  }],
  ['agent override with different agent case', {
    agent: 'Alma', options: { agentModels },
  }],
  ['agent override with different model case', {
    agent: 'alma', model: sol.toUpperCase(), options: overrideOptions,
  }],
  ['agent override with a model substring', {
    agent: 'alma', model: 'gpt-6.2-sol', options: overrideOptions,
  }],
  ['agent override model present only in the body', {
    agent: 'alma', model: 'other/model', options: overrideOptions,
  }],
  ['non-string original model with an override', {
    agent: 'alma', model: null, options: overrideOptions,
  }],
  ['forwarded origin with no rule despite an overridden immediate agent', {
    agent: 'alma', caller: { agent: 'other' }, options: overrideOptions,
  }],
  ['empty caller agent does not fall back to the immediate agent', {
    agent: 'alma', caller: { agent: '' }, options: overrideOptions,
  }],
  ['inherited standalone agent override', {
    agent: 'openclaw', options: { agentModels: Object.create(agentModels) },
  }],
  ['inherited standalone model override', {
    agent: 'openclaw',
    options: { agentModels: { openclaw: Object.create({ [sol]: 'fast' }) } },
  }],
  ['origin agent outside the allowlist despite an allowed immediate agent', {
    caller: { agent: 'other' },
  }],
  ['agent with different case', { agent: 'Codex' }],
  ['model substring', { model: 'gpt-6.2-sol' }],
  ['model present only in the body', { model: 'other/model' }],
  ['missing options', { options: undefined }],
  ['null options', { options: null }],
  ['empty options', { options: {} }],
  ['non-array agents', { options: { ...context.options, agents: 'codex' } }],
  ['array instead of a model map', {
    model: '0',
    options: { ...context.options, models: ['priority'] },
  }],
  ['null model map', { options: { ...context.options, models: null } }],
  ['inherited model rule', {
    options: { ...context.options, models: Object.create({ [sol]: 'priority' }) },
  }],
  ['unsupported tier', { options: { ...context.options, models: { [sol]: 'default' } } }],
  ['non-string tier', { options: { ...context.options, models: { [sol]: ['fast'] } } }],
];

for (const [name, tier] of [
  ['passthrough', 'passthrough'],
  ['unsupported string', 'default'],
  ['different tier case', 'FAST'],
  ['undefined', undefined],
  ['null', null],
  ['array', ['fast']],
  ['object', {}],
  ['boolean', false],
  ['number', 0],
]) {
  passthrough.push([`explicit ${name} override blocks the shared rule`, {
    agent: 'alma',
    options: { ...context.options, agentModels: { alma: { [sol]: tier } } },
  }]);
}

for (const [name, overrides] of passthrough) {
  test(`${name} passes through unchanged`, () => {
    for (const fields of [{}, { service_tier: 'flex' }]) {
      const body = Object.freeze({ model: sol, input: 'hello', ...fields });
      assert.equal(onRequest(body, { ...context, ...overrides }), undefined);
    }
  });
}
