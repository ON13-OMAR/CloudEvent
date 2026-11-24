const { createApp } = require('./src/app');

const port = process.env.PORT || 3004;
createApp().listen(port, () => console.log(`notification-service listening on :${port}`));
