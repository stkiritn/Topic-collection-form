const { spawn, execFile } = require('child_process');
require('dotenv').config();

const port = Number(process.env.PORT || 3000);
let url = `http://localhost:${port}`;
const server = spawn(process.execPath, ['frontend/server.js'], {
	stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
	windowsHide: true
});

let browserOpened = false;

server.on('error', (error) => {
	console.error('サーバーを起動できませんでした:', error.message);
	process.exitCode = 1;
});

server.on('exit', (code) => {
	if (code !== 0) process.exitCode = code || 1;
});

server.on('message', (message) => {
	if (message?.type === 'server-ready' && Number.isInteger(message.port)) {
		url = `http://localhost:${message.port}`;
		openBrowser();
	}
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

