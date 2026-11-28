// One REST API in API Gateway: /api/<name>/... is forwarded to the Lambda that owns <name>.
const gateway = require('@aws-sdk/client-api-gateway');
const { LambdaClient, AddPermissionCommand } = require('@aws-sdk/client-lambda');
const { CLIENT, REGION, NAMES, ROUTES, arn, functionName } = require('./config');
const { createIfMissing } = require('./lambdas');

const api = new gateway.APIGatewayClient(CLIENT);
const lambda = new LambdaClient(CLIENT);

async function findOrCreateApi() {
  const { items = [] } = await api.send(new gateway.GetRestApisCommand({ limit: 500 }));
  const existing = items.find((item) => item.name === NAMES.api);
  if (existing) return existing.id;

  const created = await api.send(
    new gateway.CreateRestApiCommand({
      name: NAMES.api,
      // Banner uploads are files, so they must pass through unchanged.
      binaryMediaTypes: ['multipart/form-data'],
    })
  );
  return created.id;
}

async function findOrCreateResource(restApiId, parent, pathPart) {
  const { items } = await api.send(new gateway.GetResourcesCommand({ restApiId, limit: 500 }));
  const existing = items.find((r) => r.parentId === parent && r.pathPart === pathPart);
  if (existing) return existing.id;

  const created = await api.send(
    new gateway.CreateResourceCommand({ restApiId, parentId: parent, pathPart })
  );
  return created.id;
}

// Every HTTP method goes to the Lambda; Express checks the token and the role.
async function forward(restApiId, resourceId, name) {
  const target = { restApiId, resourceId, httpMethod: 'ANY' };
  await createIfMissing(
    api,
    new gateway.PutMethodCommand({ ...target, authorizationType: 'NONE' })
  );
  const functionArn = arn('lambda', `function:${functionName(name)}`);
  await api.send(
    new gateway.PutIntegrationCommand({
      ...target,
      type: 'AWS_PROXY',
      integrationHttpMethod: 'POST',
      uri: `arn:aws:apigateway:${REGION}:lambda:path/2015-03-31/functions/${functionArn}/invocations`,
    })
  );
}

async function deployApi() {
  const restApiId = await findOrCreateApi();
  const { items } = await api.send(new gateway.GetResourcesCommand({ restApiId, limit: 500 }));
  const root = items.find((r) => r.path === '/').id;
  const apiRoot = await findOrCreateResource(restApiId, root, 'api');

  for (const [path, name] of Object.entries(ROUTES)) {
    const base = await findOrCreateResource(restApiId, apiRoot, path);
    const rest = await findOrCreateResource(restApiId, base, '{proxy+}');
    await forward(restApiId, base, name);
    await forward(restApiId, rest, name);
    console.log(`  /api/${path} -> ${functionName(name)}`);
  }

  for (const name of new Set(Object.values(ROUTES))) {
    await createIfMissing(
      lambda,
      new AddPermissionCommand({
        FunctionName: functionName(name),
        StatementId: 'apigateway',
        Action: 'lambda:InvokeFunction',
        Principal: 'apigateway.amazonaws.com',
        SourceArn: arn('execute-api', `${restApiId}/*/*/*`),
      })
    );
  }

  await api.send(new gateway.CreateDeploymentCommand({ restApiId, stageName: NAMES.stage }));
  return { id: restApiId, url: `http://${restApiId}.execute-api.localhost.floci.io:4566/${NAMES.stage}` };
}

module.exports = { deployApi };
