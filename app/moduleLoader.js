// Discover commands and events without loading helpers from deeper directories.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function discoverModules(rootPath, directory, fileSystem = fs) {
    const directoryPath = path.join(rootPath, directory);
    const modules = [];
    for (const item of fileSystem.readdirSync(directoryPath, { withFileTypes: true })) {
        const basePath = item.isDirectory() ? `./${directory}/${item.name}/` : `./${directory}/`;
        const files = item.isDirectory()
            ? fileSystem.readdirSync(path.join(directoryPath, item.name)).filter(file => file.endsWith('.js'))
            : item.name.endsWith('.js') ? [item.name] : [];
        for (const file of files) modules.push({ file, basePath, path: path.resolve(rootPath, basePath, file) });
    }
    return modules;
}

function loadCommands({ rootPath, commandConfig, commandMap, fileSystem, load = require }) {
    const definitions = [];
    for (const entry of discoverModules(rootPath, 'commands', fileSystem)) {
        const Command = load(entry.path);
        const command = new Command(commandConfig);
        if (typeof command.name === 'string' && command.name.trim()) commandMap.set(command.name, command);
        for (const data of Array.isArray(command.data) ? command.data : [command.data]) {
            const definition = data.toJSON();
            definitions.push(definition);
            if (definition.name) commandMap.set(definition.name, command);
        }
    }
    return definitions;
}

function loadEvents({ rootPath, fileSystem, load = require }) {
    return discoverModules(rootPath, 'events', fileSystem).map(entry => ({ ...entry, event: load(entry.path) }));
}

function registerEvents({ modules, client, commandConfig, lifecycle, consoleObject = console }) {
    // EventEmitter does not await listeners. Observe both thrown errors and rejected promises here.
    const listen = (name, handler, once = false) => {
        client[once ? 'once' : 'on'](name, (...args) => {
            if (lifecycle.stopping) return;
            try {
                return Promise.resolve(handler(...args)).catch(error => consoleObject.error(`[REVENANT LOG] Event ${name} failed:`, error));
            } catch (error) {
                consoleObject.error(`[REVENANT LOG] Event ${name} failed:`, error);
            }
        });
    };
    for (const { file, basePath, event } of modules) {
        if (typeof event.register === 'function') {
            event.register(client, commandConfig);
            consoleObject.log(`[REVENANT LOG] Registered Event Group: ${basePath}${file}`);
        } else if (event.name && typeof event.execute === 'function') {
            listen(event.name, (...args) => event.execute(...args, commandConfig), event.once);
            consoleObject.log(`[REVENANT LOG] Registered Event: ${event.name} (${basePath}${file})`);
        }
    }
}

module.exports = { discoverModules, loadCommands, loadEvents, registerEvents };
