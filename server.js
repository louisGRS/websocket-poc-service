const { createServer } = require('http');
const { Server } = require('socket.io');
const { spawn } = require('child_process');
const { appendFileSync } = require('fs');

const PORT = 3005;
const LOG_FILE = './log.txt';

// Create HTTP server
const httpServer = createServer();

// Create Socket.IO server
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Store client shells
const clientShells = new Map();

io.on('connection', (socket) => {
  console.log(`Client connected: ${socket.id}`);

  // Spawn a persistent bash shell for this client
  const shell = spawn('bash', [], {
    cwd: process.cwd()
  });

  // Store the shell process
  clientShells.set(socket.id, {
    process: shell,
    pingInterval: null
  });

  // Handle stdout from shell
  shell.stdout.on('data', (data) => {
    const output = data.toString();
    socket.emit('shell-output', output);
  });

  // Handle stderr from shell
  shell.stderr.on('data', (data) => {
    const error = data.toString();
    socket.emit('shell-error', error);
  });

  // Handle shell process errors
  shell.on('error', (error) => {
    console.error(`Shell error for ${socket.id}:`, error);
    socket.emit('shell-error', `Process error: ${error.message}`);
  });

  // Handle shell process exit
  shell.on('close', (code) => {
    console.log(`Shell process closed for ${socket.id} with code ${code}`);
  });

  // Set up periodic ping (every 5 seconds)
  const pingInterval = setInterval(() => {
    socket.emit('ping', { timestamp: new Date().toISOString() });
  }, 5000);

  // Store the interval
  clientShells.get(socket.id).pingInterval = pingInterval;

  // Handle incoming messages from client
  socket.on('message', (data) => {
    const message = typeof data === 'string' ? data : JSON.stringify(data);
    const logEntry = `[${new Date().toISOString()}] Client ${socket.id}: ${message}\n`;

    // Log to file
    try {
      appendFileSync(LOG_FILE, logEntry);
      console.log(`Logged message from ${socket.id}`);
    } catch (error) {
      console.error('Error writing to log file:', error);
    }

    // Execute the message as a bash command
    shell.stdin.write(`${message}\n`);
  });

  // Handle client disconnect
  socket.on('disconnect', () => {
    console.log(`Client disconnected: ${socket.id}`);

    const clientData = clientShells.get(socket.id);
    if (clientData) {
      // Clear the ping interval
      if (clientData.pingInterval) {
        clearInterval(clientData.pingInterval);
      }

      // Kill the shell process
      if (clientData.process) {
        clientData.process.kill();
      }

      // Remove from map
      clientShells.delete(socket.id);
    }
  });
});

// Start the server
httpServer.listen(PORT, () => {
  console.log(`WebSocket server running on port ${PORT}`);
  console.log(`Clients can connect to: ws://localhost:${PORT}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down gracefully...');

  // Clean up all client shells
  clientShells.forEach((clientData, socketId) => {
    if (clientData.pingInterval) {
      clearInterval(clientData.pingInterval);
    }
    if (clientData.process) {
      clientData.process.kill();
    }
  });

  httpServer.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});
