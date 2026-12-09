const { spawn, execFile } = require('child_process');
const http = require('http');
require('dotenv').config();

const port = Number(process.env.PORT || 3000);
const url = `http://localhost:${port}`;
const server = spawn(process.execPath, ['frontend/server.js'], {
	stdio: 'inherit',
	windowsHide: true
});

let browserOpened = false;
let serverExited = false;

server.on('error', (error) => {
	console.error('サーバーを起動できませんでした:', error.message);
	process.exitCode = 1;
});

server.on('exit', (code) => {
	serverExited = true;
	if (!browserOpened && code !== 0) process.exitCode = code || 1;
});

function openBrowser() {
	if (browserOpened) return;
	browserOpened = true;
	let command;
	let args;
	if (process.platform === 'win32') {
		command = 'cmd';
		args = ['/c', 'start', '""', url];
	} else if (process.platform === 'darwin') {
		command = 'open';
		args = [url];
	} else {
		command = 'xdg-open';
		args = [url];
	}
	execFile(command, args, (error) => {
		if (error) console.error(`ブラウザーを自動で開けませんでした。${url} を開いてください。`);
	});
	console.log(`ブラウザーで ${url} を開きます。`);
}

function waitForServer() {
	if (serverExited) return;
	const request = http.get(url, (response) => {
		response.resume();
		openBrowser();
	});
	request.setTimeout(1000, () => request.destroy());
	request.on('error', () => setTimeout(waitForServer, 300));
}

waitForServer();
