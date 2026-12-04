const { getCurrentAuthVersion } = require('./authVersion');

function requireAuth(req, res, next){
    // ログイン成功時にセットしたセッションフラグを確認
    const currentAuthVersion = getCurrentAuthVersion();
    if(req.session && req.session.authenticated && currentAuthVersion && req.session.authVersion === currentAuthVersion){
        return next();
    }

    // APIリクエストの場合はリダイレクトではなく 401 エラーを返す
    const requestUrl = req.originalUrl || req.path || '';
    if(requestUrl.startsWith('/api/')){
        return res.status(401).json({error: "認証が必要です"});
    }

    // 画面への直接アクセスの場合はログイン画面へ戻す
    return res.redirect('/')
}

module.exports = requireAuth;
