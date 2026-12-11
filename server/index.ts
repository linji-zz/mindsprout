import { createApp } from './app.ts';
import { config } from './config.ts';

const { app, store, speech } = createApp();
const server = app.listen(config.port, config.host, () => console.log(`知芽 MindSprout：http://${config.host}:${config.port}`));
const close = () => { speech.close(); server.close(() => { store.close(); process.exit(0); }); };
process.on('SIGINT', close);
process.on('SIGTERM', close);
