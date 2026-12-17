# Segurança · login seguro e regras do banco

Este guia explica como ativar o login seguro do Partner e o que ainda falta para o banco ficar totalmente fechado.

## Como era

- As senhas ficavam gravadas, em texto puro, no documento `sst_erp_state/main` (`usersDb[].pass`) e em todas as cópias de `sst_erp_backups`.
- O login era conferido no navegador, então as regras do Firestore precisavam deixar o banco aberto para qualquer pessoa.
- Quem tivesse a configuração do Firebase (ela é pública, está no código) conseguia ler e alterar todos os dados sem passar pela tela de login.

## Etapa 1 (este pacote): login seguro

| O quê | Onde |
|---|---|
| Senhas guardadas e conferidas pelo **Firebase Authentication** (Google), nunca no banco | `partner-auth.js` |
| Perfil de cada usuário (nível, ativo, período de teste) em `sst_usuarios/{uid}`, que só Administrador e Master alteram | `firestore.rules` |
| Período de teste conferido também no servidor | `firestore.rules` (`acessoAte`) |
| Master só cria e altera contas de **Usuário** e do **Terminal CIPA** | `firestore.rules` + tela |
| Mesmo login para Sistema SST, Lista de Presença e Acesso de Terceiros | `partner-auth.js` |
| Sessão encerra sozinha após 12 h | `partner-auth.js` |
| Testes automáticos das regras e do login no navegador | `testes/`, GitHub Actions |

Nesta etapa, os **dados** (`sst_erp_state`, `sst_erp_backups`, `sst_fds_files`) continuam abertos nas regras, porque os portais sem login ainda leem e gravam direto no banco. Isso muda na etapa 2.

## Passo a passo para ativar

Faça na ordem, de preferência no mesmo dia.

1. **Ativar o login por e-mail/senha no Firebase**
   Console do Firebase › projeto **modulo-sst** › *Authentication* › *Método de login* › **E-mail/senha** › Ativar › Salvar.
   (Se o *Authentication* nunca foi usado, clique antes em *Começar*.)

2. **Publicar as regras novas**
   *Firestore Database* › *Regras*. Antes de colar, copie as regras atuais para um bloco de notas (para voltar atrás, se precisar). Depois cole o conteúdo de [`firestore.rules`](firestore.rules) e clique em **Publicar**.

3. **Publicar o código**
   Faça o merge do PR do **sistema-sst** e depois o do **acesso-terceiros**. Espere uns 2 minutos (GitHub Pages).

4. **Ativar o login seguro**
   Abra o Sistema SST e entre como **admin** (senha de sempre). Vai aparecer *Ativar o login seguro*. Se não aparecer, vá em *Administração › Gerenciar Usuários › Ativar login seguro*.
   - Defina a sua **nova senha** (mínimo 8 caracteres, com letras e números).
   - Deixe marcada a opção **Gerar senha provisória nova para todos** (recomendado: como o banco esteve aberto, as senhas atuais podem ser conhecidas).
   - No fim aparece a lista de senhas provisórias. **Imprima ou anote**: ela não aparece de novo.

5. **Repassar as senhas provisórias**
   Cada usuário entra com a senha provisória e é obrigado a criar uma senha pessoal. O Terminal de Votação CIPA também recebe senha provisória.

Pronto. A partir daqui nenhuma senha fica no banco.

### Se algo der errado

| Situação | O que fazer |
|---|---|
| "O login por e-mail/senha não está habilitado" | Faça o passo 1 e tente de novo. |
| "Sem permissão" ao ativar | As regras do passo 2 não foram publicadas. |
| Um usuário ficou sem acesso | *Gerenciar Usuários* › 🔑 **Senha** › defina uma senha nova (cria a conta dele). |
| Administrador esqueceu a senha | Outro Administrador redefine pelo 🔑. Se não houver outro, apague no Console o documento `sst_config/seguranca` e as coleções `sst_usuarios` e `sst_logins`, defina uma senha em `usersDb` do `sst_erp_state/main` e ative de novo. |
| Voltar atrás | Republique as regras antigas. O código continua funcionando no modo antigo enquanto `sst_config/seguranca` não existir. |

## Auditoria de usuários

*Administração › 🕵️ Auditoria de Usuários* (aparece **só para o Administrador**; o Master não vê).

| O que fica registrado | Exemplo |
|---|---|
| Entrada e saída | "Entrou por usuário e senha", "Entrou por biometria" |
| Telas abertas | "Treinamentos › Matriz de Cursos" |
| Alterações de dados (comparando o banco antes e depois de cada gravação) | "Funcionários: 1 incluído (Caio); 1 alterado (Ana Souza)" |
| Gestão de contas e senhas | "Conta criada: carlos (Usuario)", "Senha redefinida do usuário carlos" |

Cada registro guarda data e hora do servidor, usuário, nível, tela, detalhes e dispositivo. Filtros por período, usuário, ação e texto; exportação para Excel (CSV).

Proteções (em [`firestore.rules`](firestore.rules), coleção `sst_auditoria`):

- só o Administrador lê;
- cada usuário só grava registros com o próprio uid e com o horário do servidor;
- ninguém altera nem apaga um registro, nem o Administrador.

**Para ativar:** publique de novo o [`firestore.rules`](firestore.rules) no Console do Firebase (*Firestore Database › Regras › colar › Publicar*). Sem isso a tela mostra "Sem permissão" e nada é gravado.

Não ficam registradas as tentativas de login com senha errada (sem login confirmado não dá para saber quem tentou) nem as ações feitas pelos portais sem login (votação CIPA, terceiros, FDS etc.).

## Etapa 2 (próxima): fechar o banco

Para fechar os dados, os portais sem login precisam deixar de ler e gravar direto no banco:

- Votação CIPA (link remoto e placa), FDS, PTE-APR, PET de espaço confinado, brigadistas, leitura de procedimentos, documentos de terceiros, assinatura de investigação de acidente;
- o terminal da portaria (Acesso de Terceiros);
- a leitura do SST feita pelo PPR/PCA, pelo Sistema de Compras e pelo Arquivo Morto.

Quando isso estiver pronto, troque em `firestore.rules`:

```
function portaisAbertos() { return true; }
```

por

```
function portaisAbertos() { return false; }
```

e publique de novo.

## Limites que continuam existindo

- **Todos os dados ficam em um documento só.** Depois da etapa 2, um usuário logado consegue ler o documento inteiro pela API, mesmo os módulos que a tela esconde dele. Para separar por módulo ou por empresa, seria preciso reestruturar o banco. Para vender, o caminho recomendado é **um projeto Firebase por cliente**.
- **Biometria** é um desbloqueio do próprio aparelho: ela libera a sessão que ficou guardada nele (até 12 h). Não substitui a senha num aparelho novo.
- As **cópias antigas** em `sst_erp_backups` ainda têm as senhas antigas. Com as senhas provisórias, essas senhas deixam de valer.

## Testes

```bash
cd testes
npm ci --legacy-peer-deps
npx playwright install chromium
npm test          # regras + login no navegador (precisa de Java para o emulador)
```

O GitHub Actions roda os testes a cada PR que mexa em regras, login ou páginas.

## Questionário psicossocial online

O questionário anônimo (PGR › Riscos Psicossociais › 📨 Questionário online) usa três coleções próprias, fora do documento principal:

| Coleção | O que guarda | Quem lê |
|---|---|---|
| `sst_psico_campanhas` | Situação da campanha (Aberta/Encerrada), nome, data final, mínimo | Qualquer um (o portal precisa saber se está aberta) |
| `sst_psico_tokens` | Link de resposta: só campanha e GHE, **sem nome** | Quem tem o link lê o próprio; listar, só a equipe |
| `sst_psico_respostas` | Notas de 1 a 5, data do dia; **sem nome, e-mail, telefone ou horário** | Só a equipe |

- A resposta é gravada junto com a marca "usado" do link, numa única operação: cada link vale para uma resposta.
- Ninguém altera uma resposta depois de enviada.
- O documento principal guarda só **quem foi convidado** (para lembretes), nunca o link.
- O portal (`?psico=1&t=...`) não lê o documento principal, então continua funcionando na etapa 2.
- Limite conhecido: quem envia o convite pelo WhatsApp ou e-mail vê o link na mensagem. Para que nem o remetente veja, o envio teria de ser feito por um servidor (API do WhatsApp Business ou e-mail automático por servidor).

**Para ativar:** publique o `firestore.rules` deste pacote (Console do Firebase › Firestore Database › Regras), como no passo 2 acima. Sem as regras novas, o portal mostra "Link inválido" e a criação de campanha falha com "sem permissão".

### Indicadores do RH

`sst_psico_rh/{token}`: pedido de indicadores enviado ao RH por link (Questionário online › 📈 Indicadores do RH). Guarda só números por GHE (empregados, dias perdidos, afastamentos, desligamentos, horas extras, acidentes, denúncias), observações e o nome de quem preencheu. Quem tem o link lê e altera apenas `dados`, `obs`, `status` (pendente/enviado), `enviadoEm` e `enviadoPor`; a equipe cria, bloqueia e apaga. O campo de afastamentos por transtornos mentais (CID F) fica bloqueado em GHEs com menos de 5 pessoas.
