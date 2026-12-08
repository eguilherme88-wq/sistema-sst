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
