// Teste de ponta a ponta do login seguro, no navegador (Playwright) com os
// emuladores do Firebase (Auth + Firestore). Roda no GitHub Actions:
//   firebase emulators:exec --only firestore,auth "node --test e2e.test.mjs"
// Simula um banco no modo antigo, ativa o login seguro pelo Administrador
// e confere tudo o que muda para os usuários.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJ = "modulo-sst";
const FS = "http://127.0.0.1:8080";
const AUTH = "http://127.0.0.1:9099";
const PORTA = 5173;
const URL_SST = `http://localhost:${PORTA}/sistema-sst/`;
const URL_LISTA = `http://localhost:${PORTA}/sistema-sst/lista-presenca-biometria/`;
const RULES = readFileSync(path.join(RAIZ, "firestore.rules"), "utf8");
const RULES_ETAPA2 = RULES.replace("function portaisAbertos() { return true; }", "function portaisAbertos() { return false; }");

/* ------------------------------ servidor ------------------------------ */
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };
let servidor;
function servir(){
  servidor = http.createServer(async (req, res) => {
    try{
      const u = new URL(req.url, "http://x");
      if(!u.pathname.startsWith("/sistema-sst/")){ res.writeHead(404).end(); return; }
      let f = path.join(RAIZ, decodeURIComponent(u.pathname.slice("/sistema-sst/".length)));
      if(!f.startsWith(RAIZ)){ res.writeHead(403).end(); return; }
      if((await stat(f).catch(() => null))?.isDirectory()) f = path.join(f, "index.html");
      const body = await readFile(f);
      res.writeHead(200, { "Content-Type": TIPOS[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" }).end(body);
    }catch(_){ res.writeHead(404).end(); }
  });
  return new Promise(r => servidor.listen(PORTA, r));
}

/* --------------------------- emulador (admin) ------------------------- */
const ADM = { Authorization: "Bearer owner", "Content-Type": "application/json" };
const docUrl = p => `${FS}/v1/projects/${PROJ}/databases/(default)/documents/${p}`;
async function regras(conteudo){
  const r = await fetch(`${FS}/emulator/v1/projects/${PROJ}:securityRules`, { method: "PUT", headers: ADM, body: JSON.stringify({ rules: { files: [{ content: conteudo }] } }) });
  assert.equal(r.status, 200, "falha ao carregar regras: " + await r.text());
}
async function gravar(p, campos){
  const r = await fetch(docUrl(p), { method: "PATCH", headers: ADM, body: JSON.stringify({ fields: campos }) });
  assert.equal(r.status, 200, await r.text());
}
async function ler(p){
  const r = await fetch(docUrl(p), { headers: ADM });
  return r.status === 200 ? r.json() : null;
}
async function lerJsonPrincipal(){
  const d = await ler("sst_erp_state/main");
  return JSON.parse(d.fields.json.stringValue);
}
async function listar(col){
  const r = await fetch(docUrl(col) + "?pageSize=100", { headers: ADM });
  return (await r.json()).documents || [];
}

/* ------------------------------ navegador ----------------------------- */
let browser, ctx, page;
const erros = [];
async function novaAba(){
  const p = await ctx.newPage();
  p.on("pageerror", e => erros.push(String(e)));
  p.on("dialog", d => d.accept());
  return p;
}
async function entrarSST(p, login, senha){
  await p.waitForSelector("#login-form", { timeout: 30000 });
  await p.fill("#login-username", login);
  await p.fill("#login-password", senha);
  await p.click('#login-form button[type="submit"]');
}
async function sairSST(p){
  await p.click("#btn-logout");
  await p.waitForSelector("#login-form", { timeout: 20000 });
}
const textoErroLogin = p => p.locator("#login-error").innerText();

before(async () => {
  await servir();
  await regras(RULES);
  // Banco no modo antigo, como está hoje em produção (senhas em usersDb).
  const estado = {
    usersDb: [
      { id: "u1", username: "admin", pass: "admin123", role: "Administrador", name: "Administrador Geral", trialExpires: null, mustChangePassword: false, employeeId: null },
      { id: "u2", username: "master", pass: "master123", role: "Master", name: "Diretoria / Master", trialExpires: null, mustChangePassword: false, employeeId: null },
      { id: "u5", username: "maria", pass: "maria2024", role: "Usuario", name: "Maria Souza", trialExpires: null, mustChangePassword: false, employeeId: null },
      { id: "u4", username: "voto_cipa", pass: "cipa2026", role: "VotacaoCIPA", name: "Terminal de Votação CIPA", trialExpires: null, mustChangePassword: false, employeeId: null }
    ],
    employees: [{ id: "e1", nome: "João Teste", matricula: "100", cargo: "Operador", setor: "Produção" }],
    modulePermissions: { master: [], usuario: ["trainings", "epi"] }
  };
  await gravar("sst_erp_state/main", { json: { stringValue: JSON.stringify(estado) } });

  browser = await chromium.launch();
  ctx = await browser.newContext({ locale: "pt-BR" });
  await ctx.addInitScript(([auth]) => {
    localStorage.setItem("partner-emulador", JSON.stringify({ host: "127.0.0.1", port: 8080, auth }));
  }, [AUTH]);
  page = await novaAba();
});
after(async () => {
  await browser?.close();
  await new Promise(r => servidor ? servidor.close(r) : r());
});

let senhaMaria = null, senhaMaster = null;
const NOVA_ADMIN = "NovaSenha2026";
const NOVA_MARIA = "MariaSegura99";

test("1. modo antigo: administrador entra com a senha antiga e ativa o login seguro", async () => {
  await page.goto(URL_SST);
  await entrarSST(page, "admin", "admin123");
  await page.waitForSelector("#ativar-seguro-form", { timeout: 20000 });
  await page.fill('#ativar-seguro-form input[name="nova"]', NOVA_ADMIN);
  await page.fill('#ativar-seguro-form input[name="conf"]', NOVA_ADMIN);
  await page.click("#ativar-seguro-ok");
  await page.getByText("Login seguro ativado").waitFor({ timeout: 60000 });
  const linhas = await page.locator(".modal-overlay table tbody tr").allInnerTexts();
  const senhaDe = login => { const l = linhas.find(t => t.split("\t")[1]?.trim() === login); return l && l.split("\t")[2].trim(); };
  senhaMaria = senhaDe("maria"); senhaMaster = senhaDe("master");
  assert.ok(senhaMaria && senhaMaster && senhaDe("voto_cipa"), "relatório sem as senhas provisórias: " + JSON.stringify(linhas));
  assert.notEqual(senhaMaria, "maria2024");
});

test("2. banco: nenhuma senha em usersDb, contas e selo criados", async () => {
  const st = await lerJsonPrincipal();
  for(const u of st.usersDb) assert.equal(u.pass, undefined, `senha ainda gravada para ${u.username}`);
  assert.ok(st.usersDb.every(u => u.authUid), "usuário sem authUid");
  assert.ok(await ler("sst_config/seguranca"), "selo não criado");
  assert.equal((await listar("sst_usuarios")).length, 4);
  const maria = (await listar("sst_usuarios")).find(d => d.fields.login.stringValue === "maria");
  assert.equal(maria.fields.mustChangePassword.booleanValue, true);
  assert.equal(maria.fields.role.stringValue, "Usuario");
});

test("3. senha antiga não funciona mais; senha provisória obriga a troca", async () => {
  await page.locator(".modal-overlay button", { hasText: "Concluir" }).click();
  await sairSST(page);
  await entrarSST(page, "maria", "maria2024");
  await page.waitForFunction(() => getComputedStyle(document.getElementById("login-error")).display !== "none", null, { timeout: 20000 });
  assert.match(await textoErroLogin(page), /incorretos/);
  await entrarSST(page, "maria", senhaMaria);
  await page.waitForSelector("#first-access-form", { timeout: 30000 });
  await page.fill('#first-access-form input[name="newPass"]', NOVA_MARIA);
  await page.fill('#first-access-form input[name="confirmPass"]', NOVA_MARIA);
  await page.click('#first-access-form button[type="submit"]');
  await page.waitForSelector("#first-access-form", { state: "detached", timeout: 30000 });
  await page.waitForSelector("#btn-logout");
  const maria = (await listar("sst_usuarios")).find(d => d.fields.login.stringValue === "maria");
  assert.equal(maria.fields.mustChangePassword.booleanValue, false);
});

test("4. recarregar a página mantém a sessão; sair encerra", async () => {
  await page.reload();
  await page.waitForSelector("#btn-logout", { timeout: 30000 });
  await sairSST(page);
  await page.reload();
  await page.waitForSelector("#login-form", { timeout: 30000 });
});

test("5. administrador: nova senha vale, cria usuário e redefine senha pela tela", async () => {
  await entrarSST(page, "admin", NOVA_ADMIN);
  await page.waitForSelector("#btn-logout", { timeout: 30000 });
  await page.evaluate(() => document.querySelector('[data-mod="admin-perms"]').click());
  await page.waitForSelector("#btn-new-user", { timeout: 20000 });
  assert.equal(await page.locator(".password-chip").count(), 0, "a senha ainda aparece na tabela");
  // novo usuário
  await page.click("#btn-new-user");
  await page.fill('#user-form input[name="name"]', "Carlos Novo");
  await page.fill('#user-form input[name="username"]', "carlos");
  await page.fill('#user-form input[name="pass"]', "Carlos12345");
  await page.click('#user-form button[type="submit"]');
  await page.waitForSelector("#user-form", { state: "detached", timeout: 30000 });
  const carlos = (await listar("sst_usuarios")).find(d => d.fields.login.stringValue === "carlos");
  assert.ok(carlos, "perfil do carlos não foi criado");
  const st = await lerJsonPrincipal();
  const c = st.usersDb.find(u => u.username === "carlos");
  assert.ok(c && !("pass" in c) && c.authUid === carlos.name.split("/").pop());
  // redefinir a senha do carlos
  await page.click(`[data-edit-pass="${c.id}"]`);
  await page.fill('#admin-pass-form input[name="newPass"]', "Carlos67890");
  await page.click('#admin-pass-form button[type="submit"]');
  await page.waitForSelector("#admin-pass-form", { state: "detached", timeout: 30000 });
  const st2 = await lerJsonPrincipal();
  assert.notEqual(st2.usersDb.find(u => u.username === "carlos").authUid, c.authUid, "a conta não foi recriada");
  await sairSST(page);
  await entrarSST(page, "carlos", "Carlos12345");
  await page.waitForFunction(() => getComputedStyle(document.getElementById("login-error")).display !== "none", null, { timeout: 20000 });
  await entrarSST(page, "carlos", "Carlos67890");
  await page.waitForSelector("#first-access-form", { timeout: 30000 });
});

test("5b. auditoria: entradas, contas e senhas ficam registradas; só o Administrador vê a tela", async () => {
  const lidos = (await (await fetch(docUrl("sst_auditoria") + "?pageSize=1000", { headers: ADM })).json()).documents || [];
  const regs = lidos.map(d => ({ acao: d.fields.acao?.stringValue, login: d.fields.login?.stringValue, detalhe: d.fields.detalhe?.stringValue || "", uid: d.fields.uid?.stringValue }));
  assert.ok(regs.some(r => r.acao === "login" && r.login === "admin"), "entrada do admin não registrada: " + JSON.stringify(regs));
  assert.ok(regs.some(r => r.acao === "logout"), "saída não registrada");
  assert.ok(regs.some(r => r.acao === "usuario" && /Conta criada: carlos/.test(r.detalhe)), "criação de conta não registrada");
  assert.ok(regs.some(r => r.acao === "senha" && /carlos/.test(r.detalhe)), "redefinição de senha não registrada");
  assert.ok(regs.filter(r => r.login === "admin" && r.acao !== "login").every(r => r.uid === "" || r.uid.length > 0));
  // Tela: o Administrador vê a aba; o Master não. Contexto novo (sem a
  // sessão do carlos, que ficou aberta na outra aba).
  const ctx3 = await browser.newContext({ locale: "pt-BR" });
  await ctx3.addInitScript(([auth]) => {
    localStorage.setItem("partner-emulador", JSON.stringify({ host: "127.0.0.1", port: 8080, auth }));
  }, [AUTH]);
  const p = await ctx3.newPage();
  p.on("pageerror", e => erros.push(String(e)));
  p.on("dialog", d => d.accept());
  await p.goto(URL_SST);
  await entrarSST(p, "admin", NOVA_ADMIN);
  await p.waitForSelector("#btn-logout", { timeout: 30000 });
  await p.evaluate(() => document.querySelector('[data-mod="admin-perms"]').click());
  await p.waitForSelector('[data-tab="admin-audit-tab"]', { timeout: 20000 });
  await p.click('[data-tab="admin-audit-tab"]');
  await p.waitForSelector(".aud-table tbody tr", { timeout: 30000 });
  assert.ok(await p.locator(".aud-table tbody tr").count() > 0);
  await sairSST(p);
  await entrarSST(p, "master", senhaMaster);
  await p.waitForSelector("#btn-logout", { timeout: 30000 });
  await p.evaluate(() => document.querySelector('[data-mod="admin-perms"]')?.click());
  await p.waitForTimeout(1000);
  assert.equal(await p.locator('[data-tab="admin-audit-tab"]').count(), 0, "o Master não deveria ver a auditoria");
  await ctx3.close();
});

test("6. Lista de Presença usa o mesmo login seguro", async () => {
  const p = await novaAba();
  await p.goto(URL_LISTA);
  await p.waitForSelector("#lLogin", { timeout: 30000 });
  await p.fill("#lLogin", "maria");
  await p.fill("#lSenha", "maria2024");
  await p.click('#loginForm button[type="submit"]');
  await p.waitForFunction(() => /incorretos/i.test(document.getElementById("loginMsg").textContent), null, { timeout: 20000 });
  await p.fill("#lLogin", "maria");
  await p.fill("#lSenha", NOVA_MARIA);
  await p.click('#loginForm button[type="submit"]');
  await p.waitForFunction(() => !document.body.classList.contains("deslogado"), null, { timeout: 30000 });
  await p.close();
});

test("7. ETAPA 2 (banco fechado): anônimo não lê nada; o sistema continua funcionando logado", async () => {
  await regras(RULES_ETAPA2);
  const anon = await fetch(`${FS}/v1/projects/${PROJ}/databases/(default)/documents/sst_erp_state/main`);
  assert.equal(anon.status, 403, "anônimo ainda consegue ler o banco");
  // contexto novo, sem sessão guardada
  const ctx2 = await browser.newContext({ locale: "pt-BR" });
  await ctx2.addInitScript(([auth]) => {
    localStorage.setItem("partner-emulador", JSON.stringify({ host: "127.0.0.1", port: 8080, auth }));
  }, [AUTH]);
  const p = await ctx2.newPage();
  p.on("pageerror", e => erros.push(String(e)));
  await p.goto(URL_SST);
  await entrarSST(p, "maria", NOVA_MARIA);
  await p.waitForSelector("#btn-logout", { timeout: 30000 });
  await ctx2.close();
  await regras(RULES);
});

test("8. sem erros de JavaScript nas páginas", () => {
  const relevantes = erros.filter(e => !/ResizeObserver|Failed to fetch|NetworkError|net::/i.test(e));
  assert.deepEqual(relevantes, []);
});
