/* =====================================================================
   Partner · Login seguro (Firebase Authentication)
   ---------------------------------------------------------------------
   Módulo compartilhado pelos apps do Partner que usam o banco do
   Sistema SST (projeto Firebase "modulo-sst"):
     • Sistema SST ............ ./partner-auth.js
     • Lista de Presença ...... ../partner-auth.js
     • Outros apps ............ https://eguilherme88-wq.github.io/sistema-sst/partner-auth.js

   Como funciona
   • A senha NUNCA fica no banco. Quem guarda e confere a senha é o
     Firebase Authentication (Google).
   • Cada usuário tem uma conta no Firebase Auth com um e-mail interno
     (ex.: maria.k3f9a2@modulo-sst.firebaseapp.com). O usuário continua
     entrando só com o "login" de sempre; o e-mail é resolvido pelo
     documento sst_logins/{login}.
   • O perfil (nível, nome, funcionário vinculado, vencimento do período
     de teste, ativo) fica em sst_usuarios/{uid}. As regras do Firestore
     usam esse perfil para liberar ou negar o acesso no servidor.
   • sst_config/seguranca marca que o login seguro foi ativado. Depois
     disso o login antigo (senha guardada no banco) deixa de existir.

   Todos os apps ficam no mesmo endereço (eguilherme88-wq.github.io) e
   usam o mesmo nome de app do Firebase ("partner-sst"), então quem entra
   em um app já fica conectado nos outros, até sair ou a sessão vencer.
   ===================================================================== */

export const FIREBASE_VER = "10.13.2";
const BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_VER}/`;

export const SST_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCNBULMuGq6-QjnhKmyzeBRvKy1euFcmTQ",
  authDomain: "modulo-sst.firebaseapp.com",
  projectId: "modulo-sst",
  storageBucket: "modulo-sst.firebasestorage.app",
  messagingSenderId: "984922559634",
  appId: "1:984922559634:web:80785c20a4add0526d424b"
};

export const APP_NAME = "partner-sst";
const APP_CADASTRO = "partner-sst-cadastro";
const SESSAO_MAX_MS = 12 * 60 * 60 * 1000;       // sessão vence após 12 h
const SESSAO_KEY = "partner-sst-auth-inicio";
export const SENHA_MIN = 8;
export const PAPEIS = ["Administrador", "Master", "Usuario", "VotacaoCIPA"];

export const COL_USUARIOS = "sst_usuarios";
export const COL_LOGINS = "sst_logins";
export const DOC_SELO = ["sst_config", "seguranca"];

let ctx = null;
let ctxPromise = null;

/* --------------------------- inicialização --------------------------- */
// Retorna { A, Au, F, app, auth, db } com os módulos do Firebase e as
// instâncias já criadas. Pode ser chamado várias vezes.
export function iniciar(config = SST_FIREBASE_CONFIG){
  if(ctx) return Promise.resolve(ctx);
  if(ctxPromise) return ctxPromise;
  ctxPromise = (async () => {
    const [A, Au, F] = await Promise.all([
      import(BASE + "firebase-app.js"),
      import(BASE + "firebase-auth.js"),
      import(BASE + "firebase-firestore.js")
    ]);
    const app = A.getApps().find(a => a.name === APP_NAME) || A.initializeApp(config, APP_NAME);
    const auth = Au.getAuth(app);
    const db = F.getFirestore(app);
    const emu = emulador();
    if(emu){
      try{ Au.connectAuthEmulator(auth, emu.auth, { disableWarnings: true }); }catch(_){}
      try{ F.connectFirestoreEmulator(db, emu.host, emu.port); }catch(_){}
    }
    ctx = { A, Au, F, app, auth, db, config, emu };
    return ctx;
  })();
  return ctxPromise;
}

// Testes automáticos: só no próprio computador (localhost) é possível
// apontar para o emulador do Firebase. Em produção isto não faz nada.
function emulador(){
  try{
    if(!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return null;
    const e = JSON.parse(localStorage.getItem("partner-emulador") || "null");
    return e && e.host && e.port && e.auth ? e : null;
  }catch(_){ return null; }
}

/* ------------------------------ utilidades --------------------------- */
export const normalizarLogin = s => String(s ?? "").trim().toLowerCase();
// ID do documento em sst_logins: o login normalizado, sem "/" (proibido em IDs).
export const loginId = s => encodeURIComponent(normalizarLogin(s));

function aleatorio(n){
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, x => abc[x % abc.length]).join("");
}
// Senha provisória legível (sem 0/O, 1/l) para o administrador repassar.
export function senhaProvisoria(){
  return aleatorio(4) + "-" + aleatorio(4) + "-" + aleatorio(2).toUpperCase();
}
function emailInterno(login, config){
  const slug = normalizarLogin(login).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 40) || "usuario";
  return `${slug}.${aleatorio(6)}@${config.authDomain}`;
}
// Data "AAAA-MM-DD" (fim do dia, horário de Brasília) → Timestamp para as regras.
function acessoAteTs(F, data){
  if(!data) return null;
  const d = new Date(String(data).slice(0, 10) + "T23:59:59-03:00");
  return isNaN(d) ? null : F.Timestamp.fromDate(d);
}
export function dataDeAcessoAte(ts){
  if(!ts) return null;
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if(isNaN(d)) return null;
  return new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 10);
}

export class ErroLogin extends Error {
  constructor(code, msg){ super(msg); this.code = code; }
}
export function mensagemErro(e){
  const c = String(e?.code || "");
  if(e instanceof ErroLogin) return e.message;
  if(/invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/.test(c)) return "Usuário ou senha incorretos!";
  if(/too-many-requests/.test(c)) return "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.";
  if(/network-request-failed|unavailable/.test(c)) return "Sem conexão com o servidor. Verifique a internet.";
  if(/weak-password/.test(c)) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if(/requires-recent-login/.test(c)) return "Por segurança, saia e entre de novo antes de trocar a senha.";
  if(/permission-denied|insufficient/.test(c)) return "Sem permissão para esta operação.";
  if(/email-already-in-use/.test(c)) return "Já existe uma conta com este login.";
  return e?.message || "Erro inesperado.";
}
export function validarSenha(s){
  s = String(s || "");
  if(s.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if(!/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) return "Use letras e números na senha.";
  return "";
}

/* ------------------------------ estado ------------------------------- */
// O login seguro já foi ativado neste banco?
export async function loginSeguroAtivo(){
  const { F, db } = await iniciar();
  const snap = await F.getDoc(F.doc(db, ...DOC_SELO));
  return snap.exists();
}

function perfilValido(p){
  if(!p || p.ativo !== true) return false;
  if(p.acessoAte){
    const d = typeof p.acessoAte.toDate === "function" ? p.acessoAte.toDate() : new Date(p.acessoAte);
    if(!isNaN(d) && Date.now() > d.getTime()) return false;
  }
  return true;
}
function montarPerfil(uid, d){
  return {
    uid,
    id: d.legacyId || uid,              // id do usuário em usersDb (Sistema SST)
    legacyId: d.legacyId || null,
    username: d.login,
    login: d.login,
    name: d.nome || d.login,
    nome: d.nome || d.login,
    role: d.role,
    ativo: d.ativo === true,
    employeeId: d.employeeId || null,
    trialExpires: dataDeAcessoAte(d.acessoAte),
    mustChangePassword: d.mustChangePassword === true,
    email: d.email || null
  };
}

// Espera o Firebase restaurar a sessão salva (se houver) e devolve o perfil
// do usuário conectado, ou null. Sessões com mais de 12 h são encerradas.
export async function sessaoAtual(){
  const { Au, auth } = await iniciar();
  if(typeof auth.authStateReady === "function") await auth.authStateReady();
  else await new Promise(r => { const off = Au.onAuthStateChanged(auth, () => { off(); r(); }); });
  const u = auth.currentUser;
  if(!u) return null;
  const inicio = Number(localStorage.getItem(SESSAO_KEY) || 0);
  if(!inicio || Date.now() - inicio > SESSAO_MAX_MS){ await sair(); return null; }
  try{
    const p = await lerPerfil(u.uid);
    if(!p || !perfilValido(p.raw)){ await sair(); return null; }
    return p.perfil;
  }catch(e){
    if(/permission|insufficient/i.test(String(e?.code || e?.message))){ await sair(); return null; }
    throw e;
  }
}
async function lerPerfil(uid){
  const { F, db } = await iniciar();
  const snap = await F.getDoc(F.doc(db, COL_USUARIOS, uid));
  if(!snap.exists()) return null;
  return { raw: snap.data(), perfil: montarPerfil(uid, snap.data()) };
}

// Entra com login + senha. Devolve o perfil ou lança ErroLogin.
export async function entrar(login, senha){
  const { F, Au, auth, db } = await iniciar();
  const id = loginId(login);
  if(!id) throw new ErroLogin("partner/vazio", "Informe o usuário.");
  const lg = await F.getDoc(F.doc(db, COL_LOGINS, id));
  if(!lg.exists()) throw new ErroLogin("partner/invalid-login", "Usuário ou senha incorretos!");
  try{
    await Au.signInWithEmailAndPassword(auth, lg.data().email, String(senha || ""));
  }catch(e){ throw new ErroLogin(e.code || "partner/erro", mensagemErro(e)); }
  try{ localStorage.setItem(SESSAO_KEY, String(Date.now())); }catch(_){}
  const p = await lerPerfil(auth.currentUser.uid).catch(() => null);
  if(!p || p.raw.ativo !== true){
    await sair();
    throw new ErroLogin("partner/inativo", "Este usuário está desativado. Fale com o administrador.");
  }
  if(!perfilValido(p.raw)){
    await sair();
    throw new ErroLogin("partner/teste-vencido", `Acesso negado: o seu período de teste expirou em ${p.perfil.trialExpires ? p.perfil.trialExpires.split("-").reverse().join("/") : "—"}. Contate o administrador.`);
  }
  return p.perfil;
}

export async function sair(){
  try{ localStorage.removeItem(SESSAO_KEY); }catch(_){}
  if(!ctx) return;
  try{ await ctx.Au.signOut(ctx.auth); }catch(_){}
}

// Troca a senha do próprio usuário. "atual" pode ser omitida logo após o
// login (o Firebase aceita trocar a senha nos primeiros minutos da sessão).
export async function trocarMinhaSenha(nova, atual){
  const { Au, F, auth, db } = await iniciar();
  const u = auth.currentUser;
  if(!u) throw new ErroLogin("partner/sem-sessao", "Sessão encerrada. Entre novamente.");
  const msg = validarSenha(nova);
  if(msg) throw new ErroLogin("partner/senha-fraca", msg);
  try{
    if(atual != null){
      await Au.reauthenticateWithCredential(u, Au.EmailAuthProvider.credential(u.email, String(atual)));
    }
    await Au.updatePassword(u, String(nova));
  }catch(e){
    if(/invalid-credential|wrong-password/.test(String(e?.code))) throw new ErroLogin(e.code, "A senha atual está incorreta!");
    throw new ErroLogin(e.code || "partner/erro", mensagemErro(e));
  }
  await F.updateDoc(F.doc(db, COL_USUARIOS, u.uid), { mustChangePassword: false, senhaAlteradaEm: F.serverTimestamp() });
}

// Confere a senha do usuário conectado sem trocar nada (ex.: confirmar
// uma ação crítica pedindo a senha de novo).
export async function confirmarSenha(senha){
  const { Au, auth } = await iniciar();
  const u = auth.currentUser;
  if(!u) return false;
  try{ await Au.reauthenticateWithCredential(u, Au.EmailAuthProvider.credential(u.email, String(senha || ""))); return true; }
  catch(_){ return false; }
}

/* ----------------------- administração de contas --------------------- */
// Cria a conta no Firebase Auth sem trocar o usuário conectado (usa uma
// segunda instância do app, que não guarda sessão).
async function criarContaAuth(email, senha){
  const { A, Au, config, emu } = await iniciar();
  const app2 = A.getApps().find(a => a.name === APP_CADASTRO) || A.initializeApp(config, APP_CADASTRO);
  let auth2;
  try{
    auth2 = Au.initializeAuth(app2, { persistence: Au.inMemoryPersistence });
    if(emu) Au.connectAuthEmulator(auth2, emu.auth, { disableWarnings: true });
  }
  catch(_){ auth2 = Au.getAuth(app2); }
  const cred = await Au.createUserWithEmailAndPassword(auth2, email, String(senha));
  const uid = cred.user.uid;
  try{ await Au.signOut(auth2); }catch(_){}
  return uid;
}

function dadosPerfil(F, uid, login, email, p, autorUid){
  return {
    login: normalizarLogin(login),
    nome: String(p.name || p.nome || login),
    role: p.role,
    legacyId: p.legacyId || p.id || null,
    employeeId: p.employeeId || null,
    acessoAte: acessoAteTs(F, p.trialExpires || null),
    mustChangePassword: p.mustChangePassword !== false,
    ativo: p.ativo !== false,
    email,
    criadoEm: F.serverTimestamp(),
    criadoPor: autorUid || null
  };
}

// Cria um usuário novo (Administrador ou Master). Devolve { uid, email }.
// p: { name, role, legacyId, employeeId, trialExpires, mustChangePassword }
export async function criarConta(login, senha, p){
  const { F, auth, db, config } = await iniciar();
  const msg = validarSenha(senha);
  if(msg) throw new ErroLogin("partner/senha-fraca", msg);
  if(!PAPEIS.includes(p.role)) throw new ErroLogin("partner/papel", "Nível de acesso inválido.");
  const id = loginId(login);
  const existe = await F.getDoc(F.doc(db, COL_LOGINS, id));
  if(existe.exists()) throw new ErroLogin("partner/login-em-uso", "Já existe um usuário cadastrado com este login!");
  const email = emailInterno(login, config);
  const uid = await criarContaAuth(email, senha);
  const b = F.writeBatch(db);
  b.set(F.doc(db, COL_USUARIOS, uid), dadosPerfil(F, uid, login, email, p, auth.currentUser?.uid));
  b.set(F.doc(db, COL_LOGINS, id), { email, uid, login: normalizarLogin(login) });
  await b.commit();
  return { uid, email };
}

// Atualiza nome, nível, funcionário, período de teste, exigência de troca
// de senha e, se mudou, o login. p traz os novos valores.
export async function atualizarConta(uid, loginAntigo, p){
  const { F, db } = await iniciar();
  const ref = F.doc(db, COL_USUARIOS, uid);
  const atual = await F.getDoc(ref);
  if(!atual.exists()) throw new ErroLogin("partner/sem-conta", "Conta de acesso não encontrada.");
  const loginNovo = normalizarLogin(p.username || p.login || loginAntigo);
  const mud = {
    login: loginNovo,
    nome: String(p.name || p.nome || loginNovo),
    role: p.role,
    employeeId: p.employeeId || null,
    mustChangePassword: p.mustChangePassword === true,
    atualizadoEm: F.serverTimestamp()
  };
  if("trialExpires" in p) mud.acessoAte = acessoAteTs(F, p.trialExpires || null);
  if("ativo" in p) mud.ativo = p.ativo !== false;
  const b = F.writeBatch(db);
  b.update(ref, mud);
  if(loginId(loginAntigo) !== loginId(loginNovo)){
    const novo = await F.getDoc(F.doc(db, COL_LOGINS, loginId(loginNovo)));
    if(novo.exists()) throw new ErroLogin("partner/login-em-uso", "Já existe outro usuário cadastrado com este login.");
    b.set(F.doc(db, COL_LOGINS, loginId(loginNovo)), { email: atual.data().email, uid, login: loginNovo });
    b.delete(F.doc(db, COL_LOGINS, loginId(loginAntigo)));
  }
  await b.commit();
}

// Redefine a senha de outro usuário. O Firebase só permite trocar a senha
// de outra pessoa pelo servidor; sem servidor, criamos uma conta nova para
// o mesmo login (a antiga é desligada). Devolve o novo uid.
export async function redefinirSenha(uidAntigo, login, senha, p){
  const { F, auth, db, config } = await iniciar();
  const msg = validarSenha(senha);
  if(msg) throw new ErroLogin("partner/senha-fraca", msg);
  const antigo = uidAntigo ? await F.getDoc(F.doc(db, COL_USUARIOS, uidAntigo)) : null;
  const base = antigo && antigo.exists() ? antigo.data() : {};
  const email = emailInterno(login, config);
  const uid = await criarContaAuth(email, senha);
  const dados = dadosPerfil(F, uid, login, email, {
    name: p?.name ?? base.nome, role: p?.role ?? base.role, legacyId: p?.legacyId ?? base.legacyId,
    employeeId: p?.employeeId ?? base.employeeId, mustChangePassword: p?.mustChangePassword !== false, ativo: true
  }, auth.currentUser?.uid);
  dados.acessoAte = p && "trialExpires" in p ? acessoAteTs(F, p.trialExpires || null) : (base.acessoAte || null);
  const b = F.writeBatch(db);
  b.set(F.doc(db, COL_USUARIOS, uid), dados);
  b.set(F.doc(db, COL_LOGINS, loginId(login)), { email, uid, login: normalizarLogin(login) });
  if(antigo && antigo.exists()) b.delete(F.doc(db, COL_USUARIOS, uidAntigo));
  await b.commit();
  return uid;
}

// Remove o acesso de um usuário (perfil + login). A conta no Firebase Auth
// fica sem perfil e não consegue mais acessar nada.
export async function removerConta(uid, login){
  const { F, db } = await iniciar();
  const b = F.writeBatch(db);
  if(uid) b.delete(F.doc(db, COL_USUARIOS, uid));
  if(login){
    const lg = await F.getDoc(F.doc(db, COL_LOGINS, loginId(login)));
    if(lg.exists() && (!uid || lg.data().uid === uid)) b.delete(F.doc(db, COL_LOGINS, loginId(login)));
  }
  await b.commit();
}

/* --------------------- ativação do login seguro ---------------------- */
// Primeiro passo da migração (ou instalação nova): cria a conta do
// administrador que está ativando, o perfil dele e o selo, tudo em uma
// gravação só. Depois disso, o administrador fica conectado pela conta nova.
// A senha informada aqui é NOVA (a antiga ficou exposta no banco).
export async function ativarLoginSeguro(login, senha, p){
  const { F, Au, auth, db, config } = await iniciar();
  const msg = validarSenha(senha);
  if(msg) throw new ErroLogin("partner/senha-fraca", msg);
  if(await loginSeguroAtivo()) throw new ErroLogin("partner/ja-ativo", "O login seguro já está ativo neste banco.");
  const email = emailInterno(login, config);
  let cred;
  try{ cred = await Au.createUserWithEmailAndPassword(auth, email, String(senha)); }
  catch(e){ throw new ErroLogin(e.code || "partner/erro", mensagemErro(e)); }
  try{ localStorage.setItem(SESSAO_KEY, String(Date.now())); }catch(_){}
  const uid = cred.user.uid;
  const b = F.writeBatch(db);
  b.set(F.doc(db, COL_USUARIOS, uid), dadosPerfil(F, uid, login, email, { ...p, role: "Administrador", ativo: true, mustChangePassword: false }, uid));
  b.set(F.doc(db, COL_LOGINS, loginId(login)), { email, uid, login: normalizarLogin(login) });
  b.set(F.doc(db, ...DOC_SELO), { ativadoEm: F.serverTimestamp(), ativadoPor: uid, versao: 1 });
  await b.commit();
  return { uid, email };
}

// Migra os demais usuários (chamado pelo administrador logo após
// ativarLoginSeguro). Cada item: { login, senha, perfil }.
// Senhas antigas curtas demais para o Firebase recebem senha provisória.
// Devolve [{ legacyId, login, uid, senhaProvisoria?, erro? }].
export async function migrarUsuarios(lista, aoProgredir){
  const out = [];
  let i = 0;
  for(const item of lista){
    i++;
    const r = { legacyId: item.perfil.legacyId || item.perfil.id, login: item.login };
    try{
      let senha = String(item.senha || "");
      if(senha.length < 6){ senha = senhaProvisoria(); r.senhaProvisoria = senha; }
      const { F, auth, db, config } = await iniciar();
      const id = loginId(item.login);
      const existe = await F.getDoc(F.doc(db, COL_LOGINS, id));
      if(existe.exists()){ r.uid = existe.data().uid; r.jaExistia = true; }
      else{
        const email = emailInterno(item.login, config);
        const uid = await criarContaAuth(email, senha);
        const b = F.writeBatch(db);
        b.set(F.doc(db, COL_USUARIOS, uid), dadosPerfil(F, uid, item.login, email, { ...item.perfil, mustChangePassword: item.perfil.mustChangePassword !== false }, auth.currentUser?.uid));
        b.set(F.doc(db, COL_LOGINS, id), { email, uid, login: normalizarLogin(item.login) });
        await b.commit();
        r.uid = uid;
      }
    }catch(e){ r.erro = mensagemErro(e); }
    out.push(r);
    try{ aoProgredir && aoProgredir(i, lista.length, r); }catch(_){}
  }
  return out;
}

/* ------------------------ acesso para os apps ------------------------ */
// Firestore do app compartilhado (as leituras/gravações levam o login).
export async function banco(){ const c = await iniciar(); return { F: c.F, db: c.db }; }

const api = {
  iniciar, banco, loginSeguroAtivo, sessaoAtual, entrar, sair, trocarMinhaSenha, confirmarSenha,
  criarConta, atualizarConta, redefinirSenha, removerConta, ativarLoginSeguro, migrarUsuarios,
  normalizarLogin, loginId, senhaProvisoria, validarSenha, mensagemErro, dataDeAcessoAte,
  SENHA_MIN, PAPEIS, SST_FIREBASE_CONFIG, ErroLogin
};
export default api;
