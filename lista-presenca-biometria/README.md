# Partner · Lista de Presença Biométrica

Módulo do **Partner – Sistema Modular de SST** para registrar a presença nos treinamentos do **Plano Anual de Treinamento** (e em treinamentos fora do plano) com **assinatura por biometria**.

🔗 **Acesse:** https://eguilherme88-wq.github.io/sistema-sst/lista-presenca-biometria/

## Integração com o Partner

- **Login:** mesmos usuários e senhas do Partner (Geral → Usuários). Níveis Administrador, Master e Usuário.
- **Funcionários e Plano Anual:** lidos do banco do Partner (Firebase, `sst_erp_state/main`), **somente leitura**. Os participantes previstos no plano aparecem destacados na lista.
- **Biometria:** quem já tem biometria digital no Cadastro Geral do Partner assina direto. Para os demais, a biometria pode ser cadastrada no módulo.
- **Dados do módulo:** as listas de presença, as biometrias cadastradas aqui, os treinamentos fora do plano e os acessos ficam em documentos próprios do mesmo banco (`sst_erp_state/lista_presenca_main` e `sst_erp_state/lista_presenca_sessoes_AAAA-MM`). Esses dados são compartilhados entre computadores, celulares e tablets. O documento principal do Partner nunca é alterado.
- **Sem internet:** o módulo usa a última cópia e envia as assinaturas quando a conexão voltar. O login precisa de internet.

## Matriz de acesso

| Nível (do Partner) | O que pode no módulo |
|---|---|
| **Administrador** | Acesso total. Define os acessos de Masters e Usuários. |
| **Master** | Acessos definidos pelo Administrador. Define os acessos **somente dos Usuários**, apenas com permissões que ele possui. |
| **Usuário** | Acessos definidos pelo Administrador ou por um Master. |

## App instalável (PWA)

| Plataforma | Como instalar |
|---|---|
| Windows / Linux / macOS (Chrome ou Edge) | Botão **📲 Instalar app** |
| Android (Chrome) | Botão **📲 Instalar app** |
| iPhone / iPad | Safari → **Compartilhar** → **Adicionar à Tela de Início** |
| macOS (Safari) | **Arquivo → Adicionar ao Dock** |

O app tem `id`, `scope`, service worker, cache e chaves de armazenamento próprios (prefixos `partner_lp` / `partner-lista-presenca-biometria-`). Assim, ele não conflita com o app do Partner nem com outros apps de `eguilherme88-wq.github.io`. Depois de instalado, o botão de instalar some.

## Estrutura

```
index.html             aplicativo
manifest.webmanifest   configuração do app instalável
sw.js                  service worker (funcionamento offline)
icons/                 ícones do app
```
