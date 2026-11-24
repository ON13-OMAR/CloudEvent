module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  testTimeout: 60000,
  setupFiles: ['<rootDir>/tests/jest.setup.js'],
  collectCoverageFrom: [
    'packages/shared/src/**/*.js',
    'services/*/src/services/**/*.js',
    'services/*/src/middlewares/**/*.js',
  ],
};
