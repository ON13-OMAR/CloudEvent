const { createApp } = require('./src/app');

const port = process.env.PORT || 3003;
createApp().listen(port, () => console.log(`registration-service listening on :${port}`));
