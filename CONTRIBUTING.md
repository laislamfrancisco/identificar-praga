# Como ajudar o app a aprender

## Sem programar

Use o app no campo e responda se a sugestão está correta. Não precisa de cadastro. A foto é enviada sem localização, fica em armazenamento privado e é usada só para melhorar a identificação.

As fotos que mais ajudam são de **doenças**, das duas **cigarrinhas** e do **pulgão-da-cana**, os pontos mais fracos hoje. Evite pessoas, placas e documentos na foto.

**Não anexe fotos em issues nem em pull requests:** tudo no repositório é público.

## Corrigir o guia ou sugerir um alvo

Abra uma issue com o nome popular, o nome científico e uma fonte confiável, ou edite `services/catalogo/data/alvos.json` e abra um pull request:

- `guia`: texto da aba Aprender, em português simples. Não inclua doses nem marcas de produtos.
- `frases`: descrições em inglês do que aparece na foto.
- `id`: não mude os existentes; as confirmações já enviadas dependem deles.

Se você mudou só o `guia`, basta rodar `npm run setup` e `npm test`. Se mudou qualquer outro campo, gere os vetores antes (veja "Incluir ou alterar um alvo" no [README](README.md)).

## Alterar o código

Siga "Rodar localmente" no [README](README.md) e rode `npm test` antes do pull request. Nunca inclua chaves, arquivos `.env` ou a pasta `dados_feedback/`.
