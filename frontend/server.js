require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto'); 
const session = require('express-session');
const { RevocableMemoryStore } = require('./middleware/revocableMemoryStore');
const requireAuth = require('./middleware/requireAuth');
const { createLoginAttemptLimiter } = require('./middleware/loginAttemptLimiter');
const { getCurrentAuthVersion } = require('./middleware/authVersion');
const topicRoutes = require('./routes/postRoutes');
const topicStore = require('./db');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const isRender = process.env.RENDER === 'true';
const trustedProxyIps = (process.env.TRUSTED_PROXY_IPS || '')
  .split(',')
  .map((ip) => ip.trim())
  .filter(Boolean);
if (isProduction && trustedProxyIps.length === 0) {
  throw new Error('TRUSTED_PROXY_IPS must list the trusted TLS proxy IPs or CIDRs in production');
}
app.set('trust proxy', isProduction ? trustedProxyIps : false);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const loginAttemptLimiter = createLoginAttemptLimiter({ maxAttempts: 10 });
app.get('/api/login-status', (req, res) => {
  const status = loginAttemptLimiter.getStatus(req.ip);
  res.set('Cache-Control', 'no-store');
  if (status.locked) {
    res.set('Retry-After', String(Math.ceil(status.retryAfterMs / 1000)));
  }
  res.json({
    locked: status.locked,
    retryAfterSeconds: status.locked ? Math.ceil(status.retryAfterMs / 1000) : 0
  });
});

// セッション設定
const sessionStore = new RevocableMemoryStore();
app.use(session({
  secret: process.env.SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 1000 * 60 * 60 * 72 // 3日間
  }
}));
app.use((req, res, next) => {
  sessionStore.bindRequest(req, res);
  next();
});

app.get('/api/session-context', requireAuth, async (req, res) => {
  try {
    if (typeof req.session.submissionScope !== 'string') {
      req.session.submissionScope = crypto.randomUUID();
    }
    const databaseGeneration = await topicStore.getDatabaseGeneration();
    res.set('Cache-Control', 'no-store');
    res.json({
      submissionScope: req.session.submissionScope,
      topicListUnlocked: req.session.topicListUnlocked === true,
      databaseGeneration
    });
  } catch {
    res.status(500).json({ error: 'ログイン情報を確認できませんでした。' });
  }
});

// 1. 公開フォルダ（index.html, css, js など）の静的配信
app.use(express.static(path.join(__dirname, 'src')));
app.use('/api/topics', requireAuth, topicRoutes);

// ③ パスワード照合関数（タイミング攻撃対策）
function verifyPassword(input, expected) {
  if (typeof input !== 'string' || !expected) return false;
  const inputBuf = Buffer.from(input);
  const expectedBuf = Buffer.from(expected);
  if (inputBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, expectedBuf);
}

// ログイン処理（index.html のフォームから POST /login へ送信する想定）
app.post('/login', (req, res) => {
  const ip = req.ip;
  const attemptStatus = loginAttemptLimiter.getStatus(ip);
  if (attemptStatus.locked) {
    const retryAfterSeconds = Math.ceil(attemptStatus.retryAfterMs / 1000);
    res.set('Retry-After', String(retryAfterSeconds));
    return res.redirect('/');
  }

  const { password } = req.body;
  if (verifyPassword(password, process.env.APP_PASSWORD)) {
    loginAttemptLimiter.reset(ip);
    // 攻撃を防ぐためのregenerate
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('サーバーエラー');
      req.session.authenticated = true; // requireAuth.js と名前を揃える
      req.session.authVersion = getCurrentAuthVersion();
      req.session.submissionScope = crypto.randomUUID();
      return res.redirect('/display');  // 専用ページへ遷移
    });
  } else {
    const failureStatus = loginAttemptLimiter.recordFailure(ip);
    if (failureStatus.locked) {
      const retryAfterSeconds = Math.ceil(failureStatus.retryAfterMs / 1000);
      res.set('Retry-After', String(retryAfterSeconds));
      return res.redirect('/');
    }
    // 誤入力時はエラーパラメータ付きでログイン画面（index.html）へ戻す
    return res.redirect('/?error=1');
  }
});

// ログアウト処理
app.post('/logout', requireAuth, (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).send('サーバーエラー');
    res.clearCookie('connect.sid', {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction
    });
    res.redirect('/');
  });
});

// 2. 保護された専用ページの配信
app.get('/display', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'protected', 'display.html')); // ② sendFile に修正
});

// 保護された関連APIの例
app.get('/api/secret-data', requireAuth, (req, res) => {
  res.json({ message: '認証済みユーザー専用のデータです' });
});

// （必要に応じて既存のルートファイルもここで読み込みます）
// const postRoutes = require('./routes/postRoutes');
// app.use('/api/posts', requireAuth, postRoutes);

const port = Number(process.env.PORT || 3000);

async function startServer() {
	await topicStore.initialize();
	const onListening = () => {
		const address = server.address();
		const actualPort = typeof address === 'object' && address ? address.port : port;
		console.log(`Server running on http://localhost:${actualPort}`);
		if (typeof process.send === 'function') {
			process.send({ type: 'server-ready', port: actualPort });
		}
	};
	const server = isRender
		? app.listen(port, '0.0.0.0', onListening)
		: app.listen(port, onListening);
}

startServer().catch((error) => {
	console.error('Failed to initialize the topic database', error);
	process.exitCode = 1;
});
