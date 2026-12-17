// Testes das regras do Firestore (rodam no emulador do Firebase).
//   cd testes && npm ci && npm test
// O GitHub Actions roda estes testes a cada alteração (.github/workflows/regras.yml).
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, getDocs, Timestamp, serverTimestamp } from "firebase/firestore";

const RULES = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const RULES_ETAPA2 = RULES.replace("function portaisAbertos() { return true; }", "function portaisAbertos() { return false; }");
if(RULES_ETAPA2 === RULES) throw new Error("Não encontrei portaisAbertos() nas regras.");

let env;
const DOM = "modulo-sst.firebaseapp.com";
const perfil = (login, role, extra = {}) => ({ login, nome: login, role, ativo: true, email: `${login}.x@${DOM}`, mustChangePassword: false, acessoAte: null, ...extra });
const futuro = () => Timestamp.fromMillis(Date.now() + 86400000);
const passado = () => Timestamp.fromMillis(Date.now() - 86400000);

async function semente(fn){ await env.withSecurityRulesDisabled(async c => fn(c.firestore())); }
// Banco já migrado: admin, master, usuário, terminal e o selo.
async function bancoMigrado(){
  await semente(async db => {
    await setDoc(doc(db, "sst_config/seguranca"), { ativadoPor: "admin1", versao: 1 });
    for(const [uid, login, role] of [["admin1","admin","Administrador"],["master1","master","Master"],["user1","maria","Usuario"],["cipa1","voto_cipa","VotacaoCIPA"]]){
      await setDoc(doc(db, "sst_usuarios", uid), perfil(login, role));
      await setDoc(doc(db, "sst_logins", login), { uid, email: `${login}.x@${DOM}`, login });
    }
    await setDoc(doc(db, "sst_erp_state/main"), { json: "{}" });
  });
}
const como = uid => env.authenticatedContext(uid).firestore();
const anonimo = () => env.unauthenticatedContext().firestore();

async function usarRegras(rules){
  // initializeTestEnvironment não troca as regras depois de criado; recria.
  await env.cleanup();
  env = await initializeTestEnvironment({ projectId: "demo-partner-sst", firestore: { rules, host: "127.0.0.1", port: 8080 } });
  await env.clearFirestore();
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-partner-sst", firestore: { rules: RULES, host: "127.0.0.1", port: 8080 } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

/* ------------------------------ ativação ------------------------------ */
test("ativação: primeiro administrador cria perfil + login + selo de uma vez", async () => {
  const db = como("novoAdmin");
  const b = writeBatch(db);
  b.set(doc(db, "sst_usuarios/novoAdmin"), perfil("admin", "Administrador"));
  b.set(doc(db, "sst_logins/admin"), { uid: "novoAdmin", email: `admin.x@${DOM}`, login: "admin" });
  b.set(doc(db, "sst_config/seguranca"), { ativadoPor: "novoAdmin", versao: 1 });
  await assertSucceeds(b.commit());
});

test("ativação: não dá para se autopromover sem o selo junto", async () => {
  const db = como("intruso");
  await assertFails(setDoc(doc(db, "sst_usuarios/intruso"), perfil("x", "Administrador")));
});

test("ativação: depois do selo, ninguém consegue ativar de novo", async () => {
  await bancoMigrado();
  const db = como("intruso");
  const b = writeBatch(db);
  b.set(doc(db, "sst_usuarios/intruso"), perfil("intruso", "Administrador"));
  b.set(doc(db, "sst_config/seguranca"), { ativadoPor: "intruso", versao: 1 });
  await assertFails(b.commit());
});

test("ativação: o selo não pode ser apagado nem alterado", async () => {
  await bancoMigrado();
  await assertFails(deleteDoc(doc(como("admin1"), "sst_config/seguranca")));
  await assertFails(updateDoc(doc(como("admin1"), "sst_config/seguranca"), { versao: 2 }));
});

/* ------------------------------ leitura ------------------------------- */
test("anônimo: lê o selo e um login específico, mas não lista logins nem perfis", async () => {
  await bancoMigrado();
  const db = anonimo();
  await assertSucceeds(getDoc(doc(db, "sst_config/seguranca")));
  await assertSucceeds(getDoc(doc(db, "sst_logins/admin")));
  await assertFails(getDocs(collection(db, "sst_logins")));
  await assertFails(getDoc(doc(db, "sst_usuarios/admin1")));
  await assertFails(getDocs(collection(db, "sst_usuarios")));
});

test("usuário: lê o próprio perfil, não o dos outros", async () => {
  await bancoMigrado();
  await assertSucceeds(getDoc(doc(como("user1"), "sst_usuarios/user1")));
  await assertFails(getDoc(doc(como("user1"), "sst_usuarios/admin1")));
  await assertFails(getDocs(collection(como("user1"), "sst_usuarios")));
  await assertSucceeds(getDocs(collection(como("master1"), "sst_usuarios")));
});

/* --------------------------- gerenciar contas ------------------------- */
function novaConta(db, uid, login, role){
  const b = writeBatch(db);
  b.set(doc(db, "sst_usuarios", uid), perfil(login, role));
  b.set(doc(db, "sst_logins", login), { uid, email: `${login}.x@${DOM}`, login });
  return b.commit();
}

test("administrador cria qualquer nível", async () => {
  await bancoMigrado();
  await assertSucceeds(novaConta(como("admin1"), "n1", "joao", "Usuario"));
  await assertSucceeds(novaConta(como("admin1"), "n2", "ana", "Master"));
  await assertSucceeds(novaConta(como("admin1"), "n3", "beto", "Administrador"));
});

test("master cria Usuário, mas não Master nem Administrador", async () => {
  await bancoMigrado();
  await assertSucceeds(novaConta(como("master1"), "n1", "joao", "Usuario"));
  await assertFails(novaConta(como("master1"), "n2", "ana", "Master"));
  await assertFails(novaConta(como("master1"), "n3", "beto", "Administrador"));
});

test("usuário comum não cria contas", async () => {
  await bancoMigrado();
  await assertFails(novaConta(como("user1"), "n1", "joao", "Usuario"));
});

test("master não altera, não apaga e não sequestra o login do administrador", async () => {
  await bancoMigrado();
  const db = como("master1");
  await assertFails(updateDoc(doc(db, "sst_usuarios/admin1"), { ativo: false }));
  await assertFails(deleteDoc(doc(db, "sst_usuarios/admin1")));
  await assertFails(deleteDoc(doc(db, "sst_logins/admin")));
  // cria uma conta de usuário e tenta apontar o login "admin" para ela
  await assertSucceeds(novaConta(db, "n1", "joao", "Usuario"));
  await assertFails(setDoc(doc(db, "sst_logins/admin"), { uid: "n1", email: `joao.x@${DOM}`, login: "admin" }));
});

test("login não pode apontar para e-mail diferente do perfil", async () => {
  await bancoMigrado();
  const db = como("admin1");
  const b = writeBatch(db);
  b.set(doc(db, "sst_usuarios/n1"), perfil("joao", "Usuario"));
  b.set(doc(db, "sst_logins/joao"), { uid: "n1", email: `outro@${DOM}`, login: "joao" });
  await assertFails(b.commit());
});

test("master redefine a senha de um Usuário (conta nova + login atualizado + perfil antigo apagado)", async () => {
  await bancoMigrado();
  const db = como("master1");
  const b = writeBatch(db);
  b.set(doc(db, "sst_usuarios/user1b"), perfil("maria", "Usuario", { email: `maria.y@${DOM}`, mustChangePassword: true }));
  b.set(doc(db, "sst_logins/maria"), { uid: "user1b", email: `maria.y@${DOM}`, login: "maria" });
  b.delete(doc(db, "sst_usuarios/user1"));
  await assertSucceeds(b.commit());
});

test("usuário só marca que trocou a senha; não muda nível nem reativa", async () => {
  await bancoMigrado();
  await semente(db => updateDoc(doc(db, "sst_usuarios/user1"), { mustChangePassword: true }));
  const db = como("user1");
  await assertFails(updateDoc(doc(db, "sst_usuarios/user1"), { role: "Administrador" }));
  await assertFails(updateDoc(doc(db, "sst_usuarios/user1"), { mustChangePassword: false, role: "Master" }));
  await assertSucceeds(updateDoc(doc(db, "sst_usuarios/user1"), { mustChangePassword: false, senhaAlteradaEm: serverTimestamp() }));
  await assertFails(updateDoc(doc(db, "sst_usuarios/user1"), { mustChangePassword: true }));
});

test("perfil com nível inválido é recusado", async () => {
  await bancoMigrado();
  await assertFails(novaConta(como("admin1"), "n1", "joao", "Deus"));
});

/* ------------------------------ dados --------------------------------- */
test("ETAPA 1: dados do sistema continuam abertos (portais)", async () => {
  await bancoMigrado();
  await assertSucceeds(getDoc(doc(anonimo(), "sst_erp_state/main")));
  await assertSucceeds(setDoc(doc(anonimo(), "sst_erp_state/main"), { json: "{}" }));
  await assertFails(getDoc(doc(anonimo(), "outra_colecao/x")));
  await assertFails(getDoc(doc(anonimo(), "sst_erp_backups/x")));
  await assertFails(getDoc(doc(anonimo(), "sst_fds_files/x")));
  await assertSucceeds(getDoc(doc(como("user1"), "sst_erp_backups/x")));
});

test("ETAPA 2: só usuário logado, ativo e no prazo acessa os dados", async () => {
  await usarRegras(RULES_ETAPA2);
  try{
    await bancoMigrado();
    await semente(async db => {
      await setDoc(doc(db, "sst_usuarios/vencido"), perfil("vencido", "Usuario", { acessoAte: passado() }));
      await setDoc(doc(db, "sst_usuarios/teste"), perfil("teste", "Usuario", { acessoAte: futuro() }));
      await setDoc(doc(db, "sst_usuarios/inativo"), perfil("inativo", "Usuario", { ativo: false }));
    });
    await assertFails(getDoc(doc(anonimo(), "sst_erp_state/main")));
    await assertFails(setDoc(doc(anonimo(), "sst_erp_state/main"), { json: "{}" }));
    await assertFails(getDoc(doc(anonimo(), "sst_erp_backups/x")));
    await assertFails(getDoc(doc(como("semPerfil"), "sst_erp_state/main")));
    await assertFails(getDoc(doc(como("vencido"), "sst_erp_state/main")));
    await assertFails(getDoc(doc(como("inativo"), "sst_erp_state/main")));
    await assertSucceeds(getDoc(doc(como("teste"), "sst_erp_state/main")));
    await assertSucceeds(getDoc(doc(como("user1"), "sst_erp_state/main")));
    await assertSucceeds(setDoc(doc(como("user1"), "sst_erp_state/main"), { json: "{}" }));
    await assertSucceeds(getDoc(doc(como("cipa1"), "sst_erp_state/main")));
  } finally {
    await usarRegras(RULES);
  }
});

/* ------------------------ questionário psicossocial ------------------------ */
const TOK = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6";
const TOK2 = "ffeeddccbbaa99887766554433221100ffee";
const NOTAS = { SOB1: 2, SOB2: 1, SOB3: 3 };
async function campanhaPsico(status = "Aberta"){
  await bancoMigrado();
  const adm = como("admin1");
  await assertSucceeds(setDoc(doc(adm, "sst_psico_campanhas/c1"), { status, nome: "Piloto", fim: "2027-02-01", min: 5, empresa: "ACME" }));
  await assertSucceeds(setDoc(doc(adm, `sst_psico_tokens/${TOK}`), { c: "c1", g: "ghe1", usado: false }));
}
function responder(db, token = TOK, dados = { c: "c1", g: "ghe1", d: "2027-01-10", r: NOTAS }){
  const b = writeBatch(db);
  b.update(doc(db, `sst_psico_tokens/${token}`), { usado: true });
  b.set(doc(db, `sst_psico_respostas/${token}`), dados);
  return b.commit();
}

test("psicossocial: funcionário sem login responde uma vez pelo link", async () => {
  await campanhaPsico();
  const anon = anonimo();
  await assertSucceeds(getDoc(doc(anon, `sst_psico_tokens/${TOK}`)));
  await assertSucceeds(getDoc(doc(anon, "sst_psico_campanhas/c1")));
  await assertSucceeds(responder(anon));
  await assertFails(responder(anonimo()));                       // segunda vez: recusado
  await assertFails(setDoc(doc(anonimo(), `sst_psico_respostas/${TOK}`), { c: "c1", g: "ghe1", d: "2027-01-10", r: { SOB1: 5 } }));
});

test("psicossocial: resposta só junto com a marca de link usado, e vice-versa", async () => {
  await campanhaPsico();
  await assertFails(setDoc(doc(anonimo(), `sst_psico_respostas/${TOK}`), { c: "c1", g: "ghe1", d: "2027-01-10", r: NOTAS }));
  await assertFails(updateDoc(doc(anonimo(), `sst_psico_tokens/${TOK}`), { usado: true }));
  await assertFails(responder(anonimo(), TOK2));                 // link que não existe
});

test("psicossocial: resposta não pode trazer nome, outro GHE ou ir para campanha encerrada", async () => {
  await campanhaPsico();
  await assertFails(responder(anonimo(), TOK, { c: "c1", g: "ghe1", d: "2027-01-10", r: NOTAS, nome: "Maria" }));
  await assertFails(responder(anonimo(), TOK, { c: "c1", g: "outro", d: "2027-01-10", r: NOTAS }));
  await assertFails(responder(anonimo(), TOK, { c: "c1", g: "ghe1", d: "2027-01-10T10:31", r: NOTAS }));
  await semente(db => setDoc(doc(db, "sst_psico_campanhas/c1"), { status: "Encerrada" }));
  await assertFails(responder(anonimo()));
});

test("psicossocial: só a equipe lê respostas, cria links e altera campanhas", async () => {
  await campanhaPsico();
  await assertSucceeds(responder(anonimo()));
  await assertFails(getDoc(doc(anonimo(), `sst_psico_respostas/${TOK}`)));
  await assertFails(getDocs(collection(anonimo(), "sst_psico_respostas")));
  await assertFails(getDocs(collection(anonimo(), "sst_psico_tokens")));
  await assertFails(setDoc(doc(anonimo(), `sst_psico_tokens/${TOK2}`), { c: "c1", g: "ghe1", usado: false }));
  await assertFails(setDoc(doc(anonimo(), "sst_psico_campanhas/c1"), { status: "Aberta" }));
  await assertFails(updateDoc(doc(como("admin1"), `sst_psico_respostas/${TOK}`), { r: { SOB1: 5 } }));
  await assertSucceeds(getDocs(collection(como("user1"), "sst_psico_respostas")));
  await assertFails(setDoc(doc(como("admin1"), `sst_psico_tokens/${TOK2}`), { c: "c1", g: "ghe1", usado: false, nome: "Maria" }));
});

test("psicossocial: portal continua funcionando na ETAPA 2", async () => {
  await usarRegras(RULES_ETAPA2);
  try{
    await campanhaPsico();
    await assertSucceeds(getDoc(doc(anonimo(), `sst_psico_tokens/${TOK}`)));
    await assertSucceeds(responder(anonimo()));
    await assertFails(getDocs(collection(anonimo(), "sst_psico_respostas")));
  } finally {
    await usarRegras(RULES);
  }
});

/* -------------------------- indicadores do RH -------------------------- */
const TRH = "0123456789abcdef0123456789abcdef0123";
async function pedidoRH(){
  await bancoMigrado();
  await assertSucceeds(setDoc(doc(como("admin1"), `sst_psico_rh/${TRH}`), { c: "c1", campanha: "Piloto", empresa: "ACME", email: "rh@x.com", nome: "", inicio: "2026-01-01", fim: "2026-12-01", ghes: [{ id: "g1", nome: "GHE-1", n: 8 }], status: "pendente", dados: {}, obs: "" }));
}
test("RH: quem tem o link lê e preenche os números", async () => {
  await pedidoRH();
  const anon = anonimo();
  await assertSucceeds(getDoc(doc(anon, `sst_psico_rh/${TRH}`)));
  await assertSucceeds(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { dados: { g1: { emp: 8, dias: 30 } }, obs: "", status: "pendente", enviadoPor: "Ana" }, { merge: true }));
  await assertSucceeds(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { dados: { g1: { emp: 8, dias: 31 } }, obs: "ok", status: "enviado", enviadoPor: "Ana" }, { merge: true }));
});
test("RH: o link não muda campanha, e-mail, GHEs nem destrava pedido bloqueado", async () => {
  await pedidoRH();
  const anon = anonimo();
  await assertFails(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { c: "outra" }, { merge: true }));
  await assertFails(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { email: "x@y.com" }, { merge: true }));
  await assertFails(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { dados: {}, obs: "", status: "bloqueado" }, { merge: true }));
  await assertFails(getDocs(collection(anon, "sst_psico_rh")));
  await assertFails(setDoc(doc(anon, `sst_psico_rh/ffffffffffffffffffffffffffff`), { c: "c1", status: "pendente" }));
  await assertSucceeds(setDoc(doc(como("admin1"), `sst_psico_rh/${TRH}`), { status: "bloqueado" }, { merge: true }));
  await assertFails(setDoc(doc(anon, `sst_psico_rh/${TRH}`), { dados: { g1: { emp: 1 } }, obs: "", status: "enviado" }, { merge: true }));
});

/* ------------------------- auditoria de usuários ------------------------- */
const regAud = (uid, extra = {}) => ({ em: serverTimestamp(), uid, login: "maria", nome: "Maria", role: "Usuario", acao: "login", modulo: "", detalhe: "Entrou por usuário e senha", dispositivo: "Windows · Chrome", ...extra });

test("auditoria: usuário ativo grava o próprio registro, com horário do servidor", async () => {
  await bancoMigrado();
  await assertSucceeds(setDoc(doc(como("user1"), "sst_auditoria/a1"), regAud("user1")));
  await assertSucceeds(setDoc(doc(como("master1"), "sst_auditoria/a2"), regAud("master1", { acao: "alteracao", detalhe: "Funcionários: 1 incluído" })));
});

test("auditoria: ninguém grava em nome de outro, sem login, com horário falso ou ação inventada", async () => {
  await bancoMigrado();
  await assertFails(setDoc(doc(como("user1"), "sst_auditoria/a1"), regAud("admin1")));
  await assertFails(setDoc(doc(anonimo(), "sst_auditoria/a2"), regAud("")));
  await assertFails(setDoc(doc(como("user1"), "sst_auditoria/a3"), regAud("user1", { em: Timestamp.fromMillis(Date.now() - 86400000) })));
  await assertFails(setDoc(doc(como("user1"), "sst_auditoria/a4"), regAud("user1", { acao: "apagar_tudo" })));
  await assertFails(setDoc(doc(como("user1"), "sst_auditoria/a5"), regAud("user1", { extra: "x" })));
  await assertFails(setDoc(doc(como("user1"), "sst_auditoria/a6"), regAud("user1", { detalhe: "x".repeat(1501) })));
});

test("auditoria: usuário desativado ou com teste vencido não grava", async () => {
  await bancoMigrado();
  await semente(async db => {
    await setDoc(doc(db, "sst_usuarios/inativo"), perfil("inativo", "Usuario", { ativo: false }));
    await setDoc(doc(db, "sst_usuarios/vencido"), perfil("vencido", "Usuario", { acessoAte: passado() }));
  });
  await assertFails(setDoc(doc(como("inativo"), "sst_auditoria/a1"), regAud("inativo")));
  await assertFails(setDoc(doc(como("vencido"), "sst_auditoria/a2"), regAud("vencido")));
});

test("auditoria: só o Administrador lê; Master e Usuário não", async () => {
  await bancoMigrado();
  await semente(async db => { await setDoc(doc(db, "sst_auditoria/a1"), { ...regAud("user1"), em: Timestamp.now() }); });
  await assertSucceeds(getDocs(collection(como("admin1"), "sst_auditoria")));
  await assertSucceeds(getDoc(doc(como("admin1"), "sst_auditoria/a1")));
  await assertFails(getDocs(collection(como("master1"), "sst_auditoria")));
  await assertFails(getDoc(doc(como("master1"), "sst_auditoria/a1")));
  await assertFails(getDocs(collection(como("user1"), "sst_auditoria")));
  await assertFails(getDoc(doc(como("user1"), "sst_auditoria/a1")));
  await assertFails(getDocs(collection(anonimo(), "sst_auditoria")));
});

test("auditoria: registros não podem ser alterados nem apagados, nem pelo Administrador", async () => {
  await bancoMigrado();
  await semente(async db => { await setDoc(doc(db, "sst_auditoria/a1"), { ...regAud("user1"), em: Timestamp.now() }); });
  await assertFails(updateDoc(doc(como("admin1"), "sst_auditoria/a1"), { detalhe: "nada" }));
  await assertFails(deleteDoc(doc(como("admin1"), "sst_auditoria/a1")));
  await assertFails(updateDoc(doc(como("user1"), "sst_auditoria/a1"), { detalhe: "nada" }));
  await assertFails(deleteDoc(doc(como("user1"), "sst_auditoria/a1")));
});

test("auditoria: antes de ativar o login seguro, aceita registros sem uid", async () => {
  await assertSucceeds(setDoc(doc(anonimo(), "sst_auditoria/a1"), regAud("")));
  await assertFails(setDoc(doc(anonimo(), "sst_auditoria/a2"), regAud("alguem")));
});
