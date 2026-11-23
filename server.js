import http from 'http';
import { app } from "./app.js";
import { initSocketServer } from "./websocket/socket.server.js";
import { initReminderScheduler } from "./jobs/notification/reminder.job.js";
import "./services/cronJobs.js";

const server = http.createServer(app);

// Initialize Socket.IO WebSocket Server
initSocketServer(server);

// Initialize Automated Reminder Cron Scheduler
initReminderScheduler();

const PORT = process.env.PORT || 8000;
server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server & WebSockets running on port ${PORT}`);
});
