// Fake, non-secret values so unit tests never touch real AWS or Floci.
process.env.NODE_ENV = 'test';
process.env.SERVICE_NAME = 'test-service';
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
process.env.COGNITO_USER_POOL_ID = 'us-east-1_test';
process.env.COGNITO_CLIENT_ID = 'test-client';
process.env.COGNITO_ISSUER = 'http://floci:4566/us-east-1_test';
process.env.CORS_ORIGINS = 'http://allowed.test';
