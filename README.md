# Pragas da Cana

App web (PWA) para celular que **identifica por foto** pragas, doenças e inimigos naturais da cana-de-açúcar e **ensina** a reconhecer e manejar cada um. A identificação roda no próprio aparelho (BioCLIP em ONNX) e funciona sem internet depois do primeiro uso.

Uso livre, **sem cadastro nem login**. O código é público: veja em [CONTRIBUTING.md](CONTRIBUTING.md) como ajudar o app a aprender.

## Serviços

| Pasta | Serviço | Função |
|---|---|---|
| `services/web` | `web` | PWA: abas Identificar e Aprender, modelo ONNX, uso offline |
| `services/catalogo` | `catalogo` | `GET /api/catalogo` (guia) e `GET /api/catalogo/classes` (vetores) |
| `services/feedback` | `feedback` | `POST /api/feedback`: guarda as confirmações dos usuários no Vercel Blob privado |
| `services/aprendizado` | não publicado | Gera os vetores e os ajusta com as confirmações (Python, GitHub Actions) |

`vercel.json` é o gateway: define os serviços e as rotas. Detalhes e medições em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Rodar localmente

Requer Node 22 ou mais novo.

```powershell
npm run setup
npm run dev      # http://localhost:8080
npm test
```

Enviar confirmações localmente exige `BLOB_READ_WRITE_TOKEN`; o resto funciona sem configuração.

## Publicar com git

Uma vez só:

1. Crie um repositório **público** e vazio no GitHub e envie o projeto:
   ```powershell
   git init -b main
   git add .
   git commit -m "Pragas da Cana"
   git remote add origin https://github.com/<usuario>/<repositorio>.git
   git push -u origin main
   ```
2. Na Vercel, abra o projeto `identificarpraga` → **Settings → Git** e conecte o repositório. Conectar o projeto existente mantém o domínio, o Blob e as variáveis.
3. Em **Settings → Build and Deployment**, deixe **Root Directory** vazio e, se houver essa opção, escolha **Services** em Framework Preset.
4. Confira se o Blob privado está conectado e se `FEEDBACK_ADMIN_KEY` (16 caracteres ou mais) existe em **Environment Variables**. Ela não é um login do app: só protege a leitura das fotos enviadas. Nunca a coloque no repositório.

Depois disso, todo push em `main` publica em produção e todo pull request ganha um endereço de teste. Se o endereço de produção pedir login da Vercel, ajuste **Settings → Deployment Protection**.

> O modelo tem 88 MB. O GitHub avisa acima de 50 MB, mas aceita até 100 MB por arquivo.

## Ensinar o modelo

Quando houver pelo menos 10 fotos confirmadas no app:

1. No GitHub, crie o secret `FEEDBACK_ADMIN_KEY` (o mesmo valor da Vercel) e, em **Settings → Actions → General**, permita que o GitHub Actions crie pull requests.
2. Em **Actions → Aprender com as confirmações**, clique em **Run workflow**.
3. Se o ajuste acertar mais que a versão só com texto, um pull request é aberto. Teste no preview e aprove.

### Espécie que ainda não está na lista

Fotos enviadas como **Outra** não entram no app sozinhas. Ao clicar em **Run workflow**, preencha também:

- `nova_especie`: o nome popular, igual ao digitado no app (maiúsculas, acentos e hífens não importam);
- `cientifico`: o nome científico, obrigatório, porque é por ele que o modelo reconhece a espécie;
- `tipo`: praga, doença ou benéfico.

O pull request cadastra a espécie em `alvos.json` e `classes.json`, com um guia provisório. Complete o guia e faça o merge: **só depois do merge** a espécie aparece na lista e é reconhecida.

## Incluir ou alterar um alvo

1. Edite `services/catalogo/data/alvos.json`. As `frases` (em inglês) definem o que o modelo procura; `guia` é o texto da aba Aprender.
2. Gere os vetores (Python 3.12):
   ```powershell
   pip install -r services/aprendizado/requirements.txt
   python services/aprendizado/aprender.py
   ```
3. Rode `npm test` e faça o commit.

Isso recria os vetores só a partir do texto. Rode o aprendizado de novo em seguida para reaplicar as confirmações.

Ao mudar arquivos de `services/web`, altere `CACHE_APP` em `sw.js`. Ao trocar o `.onnx`, altere `CACHE_MODELO`.

---

O resultado é apoio à decisão: confirme no campo com um engenheiro agrônomo antes de qualquer aplicação.
