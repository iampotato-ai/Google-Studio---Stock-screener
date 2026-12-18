import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'static/**/*', 'src/**/*', 'scripts/**/*', 'tests/**/*']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
