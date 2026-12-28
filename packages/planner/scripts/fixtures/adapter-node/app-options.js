export const appOptions = {
  basePath: '/plan',
  config: {
    inference: {
      mode: 'byo',
      alternatives: ['browser'],
      credentialPersistence: 'memory',
      byo: { presets: ['ollama', 'openrouter', 'openai', 'custom'] },
    },
  },
};
