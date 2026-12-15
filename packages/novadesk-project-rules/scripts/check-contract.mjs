import SwaggerParser from '@apidevtools/swagger-parser';

await SwaggerParser.validate(new URL('../contracts/workspace.openapi.yaml', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
console.log('OpenAPI contract is valid.');
