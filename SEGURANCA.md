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
