const { createApp } = require('./src/app');

const port = process.env.PORT || 3002;
createApp().listen(port, () => console.log(`event-service listening on :${port}`));
