const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mineflayer = require('mineflayer');
const { SocksProxyAgent } = require('socks-proxy-agent');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const activeBots = new Map();

io.on('connection', (socket) => {
    // Deploy Bots Handler
    socket.on('deploy_bots', (data) => {
        const { serverIp, serverPort, botPassword, usernames, proxies, reconnectDelay } = data;
        
        // Use custom usernames or fallback to a generated name
        const nameList = usernames && usernames.length > 0 
            ? usernames 
            : [`Bot_${Math.floor(1000 + Math.random() * 9000)}`];

        nameList.forEach((username, index) => {
            const cleanName = username.trim();
            if (!cleanName) return;

            const proxyUrl = proxies && proxies.length > 0 ? proxies[index % proxies.length] : null;
            const delay = parseInt(reconnectDelay) || 5;

            createBot(cleanName, serverIp, parseInt(serverPort), botPassword, proxyUrl, delay, socket);
        });
    });

    // Chat Handler
    socket.on('send_chat', ({ botId, message }) => {
        const bot = activeBots.get(botId);
        if (bot) bot.chat(message);
    });

    // Movement Handler
    socket.on('move_bot', ({ botId, direction, state }) => {
        const bot = activeBots.get(botId);
        if (bot && bot.entity) {
            bot.setControlState(direction, state);
        }
    });

    // Stop Bot Handler
    socket.on('stop_bot', (botId) => {
        const bot = activeBots.get(botId);
        if (bot) {
            bot.quit();
            activeBots.delete(botId);
            socket.emit('bot_status', { botId, status: 'Stopped' });
        }
    });
});

function createBot(username, host, port, password, proxyUrl, reconnectDelay, socket) {
    let agent = null;

    if (proxyUrl && proxyUrl.trim() !== '') {
        try {
            agent = new SocksProxyAgent(proxyUrl.trim());
        } catch (err) {
            socket.emit('bot_log', { botId: username, text: `Proxy Error: ${err.message}` });
        }
    }

    const botOptions = {
        host: host,
        port: port,
        username: username,
        auth: 'offline'
    };

    if (agent) {
        botOptions.agent = agent;
    }

    const bot = mineflayer.createBot(botOptions);
    activeBots.set(username, bot);

    let startTime = Date.now();
    let uptimeInterval;

    uptimeInterval = setInterval(() => {
        if (activeBots.has(username)) {
            const seconds = Math.floor((Date.now() - startTime) / 1000);
            socket.emit('bot_uptime', { botId: username, uptime: seconds });
        } else {
            clearInterval(uptimeInterval);
        }
    }, 1000);

    // Auto /register and /login on spawn
    bot.on('spawn', () => {
        socket.emit('bot_status', { botId: username, status: 'Online' });
        socket.emit('bot_log', { botId: username, text: 'Spawned in server. Executing auth commands...' });

        setTimeout(() => {
            bot.chat(`/register ${password} ${password}`);
            bot.chat(`/login ${password}`);
        }, 1500);
    });

    // Chat monitoring
    bot.on('message', (jsonMsg) => {
        const text = jsonMsg.toString();
        socket.emit('bot_chat', { botId: username, message: text });
    });

    // Disconnect and configurable auto-reconnect
    bot.on('end', (reason) => {
        socket.emit('bot_status', { botId: username, status: 'Disconnected' });
        socket.emit('bot_log', { botId: username, text: `Disconnected: ${reason}. Reconnecting in ${reconnectDelay}s...` });
        clearInterval(uptimeInterval);
        activeBots.delete(username);

        setTimeout(() => {
            createBot(username, host, port, password, proxyUrl, reconnectDelay, socket);
        }, reconnectDelay * 1000);
    });

    bot.on('error', (err) => {
        socket.emit('bot_log', { botId: username, text: `Error: ${err.message}` });
    });
}

server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
