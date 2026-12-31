export default {
  runtime: { profile: 'local' },
  consumer: {
    packages: [
      '@happyvertical/smrt-assets',
      '@happyvertical/smrt-features',
      '@happyvertical/smrt-inference',
      '@happyvertical/smrt-ingestion',
      '@happyvertical/smrt-jobs',
      '@happyvertical/smrt-preferences',
      '@happyvertical/smrt-prompts',
      '@happyvertical/smrt-profiles',
      '@happyvertical/smrt-secrets',
      '@happyvertical/smrt-subscriptions',
      '@happyvertical/smrt-tags',
      '@happyvertical/smrt-tenancy',
      '@happyvertical/smrt-users',
    ],
  },
  knowledge: { enabled: false },
};
