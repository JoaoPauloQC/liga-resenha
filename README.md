# Liga Resenha ⚽

Site da Liga Resenha: times dos amigos, personagens da ficção, mercado em **Resenhais**.

## Rodar

O banco é o Postgres do Supabase. Copie `.env.example` para `.env` e preencha a `DATABASE_URL`
(painel do Supabase → **Connect** → *Session pooler*, trocando `[YOUR-PASSWORD]` pela senha do banco).

```bash
npm install
npm start            # http://localhost:3000
```

Na primeira execução as tabelas são criadas sozinhas. Com o banco vazio, o admin também é criado: usuário `ADMIN_USER` (padrão `admin`)
e senha `ADMIN_PASSWORD` (padrão `resenha123`). **Troque a senha** em "Minha conta".

Variáveis: `DATABASE_URL` (obrigatória), `ADMIN_USER`, `ADMIN_PASSWORD`, `PORT` (padrão 3000), `DB_POOL_MAX` (conexões, padrão 5).

Para trazer dados de um banco SQLite antigo (`data/liga.db`) para um Postgres vazio: `npm run import-sqlite`.

As tabelas ficam com RLS ligado e sem políticas: a API pública do Supabase (chave publishable) não acessa nada; só o servidor, pela `DATABASE_URL`.

## Como funciona

- **Contas e times**: cada um cria uma conta e **assume** um dos 14 times da LR8 (o admin aprova) ou **funda** um time novo (o admin aprova).
- **Personagens**: não vêm pré-cadastrados. O dono pede em *Negociações → Pedidos ao admin* (um por linha: `Nome (POS) OVER [Obra]`)
  e o admin aprova, podendo ajustar antes. O admin também pode criar direto em *Admin → Personagens*.
- **Escudos**: o dono envia a imagem em *Meu time → Editar clube* e o admin pode enviar por qualquer time em *Admin → Times & Resenhais*.
  A imagem é ajustada para 256×256 e aparece em todo o site. Enquanto um time não tiver escudo, aparece o escudo com as cores e o emoji.
- **Meu time**: formação (26 opções, de retranca a tudo pro ataque: 4-3-3 normal/defensivo/ofensivo/falso 9, 4-4-2, 4-2-3-1, 3-5-2, 5-4-1, 3-3-4…), escalação no campo, posição dos jogadores, não relacionados, colocar à venda.
- **Solicitar jogador**: no mercado ou no elenco de outro time → proposta em Resenhais e/ou jogadores → o **dono aceita ou recusa** →
  o **admin homologa** → a transferência é feita e os saldos são atualizados. Se a proposta cobre o preço pedido de quem está à venda, vai direto para o admin.
- **Renovação**: pedido para subir o overall de um jogador (o admin aprova).
- **Posições extras**: cada jogador pode ter até 2 posições extras, onde rende só 0,5 a menos. O admin define; o dono pede pelo botão ➕ Posições no elenco. No cadastro, use `Nome (ATA/PE/MEI) 94`.
- **Resenhal**: todos começam com 50, o Account (campeão da LR8) com 100. O admin pode creditar/debitar com motivo; cada time vê seu extrato.
- **Admin**: pendências, times/donos/saldos, personagens, partidas (gerar turno e returno, lançar placar e gols, sortear os playoffs do 7º ao 10º),
  notícias, campeões/sedes de cada edição, usuários, configurações (abrir/fechar mercado, prazo, homologação obrigatória).
- **Colar resultados do grupo** (*Admin → Partidas*): cole a mensagem de resultado do WhatsApp (manchete, ⚽️ gols, 🟥 cartões, 🤕 lesões,
  placar tipo `Godzlima 4-0 Stunamata`), uma ou várias de uma vez. O site acha o jogo na tabela, mostra uma prévia e salva placar e eventos.
  Funciona pelo celular. A artilharia da página *Tabela* sai desses eventos.
- **Estatísticas** (*Tabela*): artilharia, assistências, melhores notas (o melhor da competição), quem foi mais vezes craque do jogo,
  goleiros com mais jogos sem sofrer gol e expulsões. Artilharia e expulsões saem dos eventos; o resto sai dos jogos simulados.
- **Amistosos**: começam na hora ou agendados para daqui a até 5 minutos (sempre ao vivo, com contagem regressiva).
  O agendado só é simulado no apito, então a escalação vale como estiver salva naquela hora.
- **Simulação própria** (*Admin → Partidas → ⚡ Simular jogos*): o motor (`public/engine.js`) simula minuto a minuto com as escalações salvas.
  - Força = overall efetivo de cada linha (jogador fora de posição perde overall, exceto −0,5 nas posições extras; linha no gol perde muito), mais uma "forma do dia" aleatória, que é o que gera zebras.
  - Sem roteiro: viradas só acontecem porque quem está perdendo no fim se lança e se expõe.
  - Estilo da formação (`FORMATION_STYLE` em `public/shared.js`, de −1 retranca a +1 tudo pro ataque): ofensivo cria mais e se expõe mais,
    defensivo sofre menos e cria menos, e retranca puxa contra-ataque contra quem se lança. Nenhuma é melhor que todas: com times iguais o aproveitamento fica parelho;
    muda o tipo de jogo (5-4-1 x 5-4-1 ~1,6 gol por jogo; 3-3-4 x 3-3-4 ~3,9). Formações equilibradas (4-3-3, 4-4-2, 4-2-3-1…) jogam igual ao motor antigo.
  - Calibragem (milhares de jogos): times iguais 41% / 25% / 34%; favorito com +2 de overall vence ~67% e perde ~14%; ~2,8 gols por jogo; viradas em ~9% dos jogos.
  - Mata-mata soma ida e volta; volta empatada no agregado ou final empatada vai para os pênaltis.
  - Lesões tiram o jogador de 1 a 4 jogos e expulsões suspendem; a escalação é completada automaticamente com os disponíveis. "Desfazer" reverte tudo isso.
  - Transmissão (`#/jogo/ID`): Normal (1 min = 1 s), Rápido (3 min = 1 s) ou Direto pro resultado, pausando nos lances importantes.
    Com **ao vivo** marcado, todos assistem juntos e o placar só aparece (e conta na tabela) depois do apito final.
    O campo mostra um lance de cada vez: o placar e o lance a lance só mudam quando a bola entra. A aba *⭐ Melhor jogador* mostra o craque do jogo com foto.
    O campo fica sabendo do próximo lance uns segundos antes e já vai puxando o jogo pro time que vai atacar (pênalti, falta e escanteio só depois de a bola chegar lá).
    No ao vivo isso funciona porque a tela anda 3 s atrás do servidor (todo mundo com o mesmo atraso); o placar só aparece nas listas depois desses 3 s.
  - Jogadas no estilo Haxball: cada finalização tem um tipo (tabela, ponta e cruzamento, contra-ataque, chute de fora,
    jogada individual, lançamento, escanteio, falta direta, rebote) que muda a narração e a animação no campo. O motor também
    narra laterais, faltas e escanteios. Tudo isso sai de uma sequência aleatória separada: o resultado e a calibragem não mudam.
  - No campo, o jogo corrido tem marcação encostando, divididas, dribles, inversões, recuo pro goleiro, lateral e tiro de meta.
- **Tabela**: classificação com G6 (verde), playoffs do 7º ao 10º (amarelo) e Z4 (vermelho).
- **Ajuste de pontos** (*Admin → Pontos*): punição ou bônus (ex.: `-3`) com motivo obrigatório. O ajuste aparece ao lado dos pontos
  e o motivo fica listado embaixo da tabela; dá para anunciar nas notícias e desfazer depois.
- **App**: o site é instalável (PWA). No Android/Chrome e no computador aparece **📲 Instalar app** no menu; no iPhone,
  o mesmo botão explica o *Compartilhar → Adicionar à Tela de Início* do Safari. Abre em tela cheia, com o ícone LR,
  e o visual carrega mesmo sem internet (os dados da liga sempre vêm ao vivo do servidor).

## Hospedar para a galera

### Vercel (mais fácil)

1. Em [vercel.com](https://vercel.com) → **Add New → Project** → importe o repositório do GitHub (sem configurar nada de build).
2. Em **Environment Variables**, cadastre:
   - `DATABASE_URL`: a mesma do `.env`, mas com a porta **6543** no lugar da 5432 (*Transaction pooler* do Supabase, feito para serverless).
   - `ADMIN_PASSWORD`: só importa se o banco estiver vazio.
3. **Deploy**. A cada push no `main` a Vercel publica de novo sozinha.

O `vercel.json` coloca o servidor na região `cle1` (Cleveland), vizinha do banco no Supabase (`us-east-2`). Se o banco mudar de região, ajuste lá.
Na Vercel o `server.js` é importado (não chama `listen`), os arquivos de `public/` saem pela CDN e as tabelas são conferidas na primeira requisição de cada instância.

### Outros

Qualquer serviço que rode Node também serve (Render, Railway, Fly.io, uma VPS) com `npm start`. Como o banco está no Supabase, não precisa de disco persistente:
basta cadastrar `DATABASE_URL` (e `ADMIN_PASSWORD`) nas variáveis de ambiente do serviço.
