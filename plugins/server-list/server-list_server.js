const router = require('../../server/endpoints');

const fs = require('fs');
const path = require('path');
const { logInfo, logError } = require('../../server/console');

const RELOAD_MINUTES = 5;   // how often the list is read again
const CONFIG_FILE = path.join(__dirname, '../../plugins_configs/server-list.json');

// written to the config file if there is none yet; afterwards edit the file, not this list
const DEFAULT_SERVERS = [
    {
        name: "AM/FM Brasov",
        api: "https://brasov.fmtuner.org/api",
        redirectUrl: "https://brasov.fmtuner.org/"
    },
    {
        name: "FM Snagov",
        api: "http://snagov.urbanfm.ro:9080/api",
        redirectUrl: "http://snagov.urbanfm.ro:9080/"
    }
];

let servers = DEFAULT_SERVERS;

function loadServers() {
    try {
        if (!fs.existsSync(CONFIG_FILE)) {
            fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
            fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_SERVERS, null, 2));
            logInfo(`Server list: created ${CONFIG_FILE}`);
        }
        // Notepad may add a byte order mark, which JSON.parse rejects
        const list = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
        if (!Array.isArray(list) || !list.every(x => x && typeof x.api === 'string' && typeof x.redirectUrl === 'string'))
            throw new Error('expected a list of entries with "name", "api" and "redirectUrl"');
        servers = list;
    } catch (err) {
        logError(`Server list: ${err.message}. The previous list is kept.`);
    }
}

loadServers();
setInterval(loadServers, RELOAD_MINUTES * 60 * 1000);

const fetchWithTimeout = async (url, timeout) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (err) {
        if (err.name === 'AbortError') {
            throw new Error('Request timed out');
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
};

router.get('/server-list/get', async (req, res) => {
    const timeout = 3000; // 3 second timeout
    const results = await Promise.allSettled(
        servers.map(async (server) => {
            try {
                const data = await fetchWithTimeout(server.api, timeout);
                return {
                    name: server.name,
                    api: server.api,
                    redirectUrl: server.redirectUrl,
                    signal: data?.sig ?? null,
                    frequency: data?.freq ?? null,
                    rdsPs: data?.ps ?? null
                };
            } catch (err) {
                return {
                    name: server.name,
                    api: server.api,
                    redirectUrl: server.redirectUrl,
                    error: true,
                    message: err.message
                };
            }
        })
    );

    const formatted = results.map(r => r.value || {
        name: "Unknown Server",
        error: true,
        message: "Unhandled error"
    });

    res.json(formatted);
});
