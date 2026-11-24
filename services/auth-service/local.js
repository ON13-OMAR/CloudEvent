const { createApp } = require('./src/app');

const port = process.env.PORT || 3001;
createApp().listen(port, () => console.log(`auth-service listening on :${port}`));
