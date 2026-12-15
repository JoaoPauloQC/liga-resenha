# Liga Resenha ⚽

Site da Liga Resenha: times dos amigos, personagens da ficção, mercado em **Resenhais**.

## Rodar

```bash
npm install
npm start            # http://localhost:3000
```

Na primeira execução é criado o admin: usuário `admin` e senha `resenha123`. **Troque a senha** em "Minha conta".
Para definir outra senha antes de subir: `ADMIN_USER=ale ADMIN_PASSWORD=suasenha npm start`.

Variáveis: `PORT` (padrão 3000), `DATA_DIR` (pasta do banco SQLite, padrão `./data`).

## Como funciona

- **Contas e times**: cada um cria uma conta e **assume** um dos 14 times da LR8 (o admin aprova) ou **funda** um time novo (o admin aprova).
- **Personagens**: não vêm pré-cadastrados. O dono pede em *Negociações → Pedidos ao admin* (um por linha: `Nome (POS) OVER [Obra]`)
  e o admin aprova, podendo ajustar antes. O admin também pode criar direto em *Admin → Personagens*.
- **Escudos**: o dono envia a imagem em *Meu time → Editar clube* e o admin pode enviar por qualquer time em *Admin → Times & Resenhais*.
  A imagem é ajustada para 256×256 e aparece em todo o site. Enquanto um time não tiver escudo, aparece o escudo com as cores e o emoji.
- **Meu time**: formação (4-3-3, 4-4-2, 4-2-3-1, 3-5-2…), escalação no campo, posição dos jogadores, não relacionados, colocar à venda.
- **Solicitar jogador**: no mercado ou no elenco de outro time → proposta em Resenhais e/ou jogadores → o **dono aceita ou recusa** →
  o **admin homologa** → a transferência é feita e os saldos são atualizados. Se a proposta cobre o preço pedido de quem está à venda, vai direto para o admin.
- **Renovação**: pedido para subir o overall de um jogador (o admin aprova).
- **Resenhal**: todos começam com 50, o Account (campeão da LR8) com 100. O admin pode creditar/debitar com motivo; cada time vê seu extrato.
- **Admin**: pendências, times/donos/saldos, personagens, partidas (gerar turno e returno, lançar placar e gols, sortear os playoffs do 7º ao 10º),
  notícias, campeões/sedes de cada edição, usuários, configurações (abrir/fechar mercado, prazo, homologação obrigatória).
- **Colar resultados do grupo** (*Admin → Partidas*): cole a mensagem de resultado do WhatsApp (manchete, ⚽️ gols, 🟥 cartões, 🤕 lesões,
  placar tipo `Godzlima 4-0 Stunamata`), uma ou várias de uma vez. O site acha o jogo na tabela, mostra uma prévia e salva placar e eventos.
  Funciona pelo celular. A artilharia da página *Tabela* sai desses eventos.
- **Simulação própria** (*Admin → Partidas → ⚡ Simular jogos*): o motor (`public/engine.js`) simula minuto a minuto com as escalações salvas.
  - Força = overall efetivo de cada linha (jogador fora de posição perde overall; linha no gol perde muito), mais uma "forma do dia" aleatória, que é o que gera zebras.
  - Sem roteiro: viradas só acontecem porque quem está perdendo no fim se lança e se expõe.
  - Calibragem (milhares de jogos): times iguais 41% / 25% / 34%; favorito com +2 de overall vence ~67% e perde ~14%; ~2,8 gols por jogo; viradas em ~9% dos jogos.
  - Mata-mata soma ida e volta; volta empatada no agregado ou final empatada vai para os pênaltis.
  - Lesões tiram o jogador de 1 a 4 jogos e expulsões suspendem; a escalação é completada automaticamente com os disponíveis. "Desfazer" reverte tudo isso.
  - Transmissão (`#/jogo/ID`): Normal (1 min = 1 s), Rápido (3 min = 1 s) ou Direto pro resultado, pausando nos lances importantes.
    Com **ao vivo** marcado, todos assistem juntos e o placar só aparece (e conta na tabela) depois do apito final.
- **Tabela**: classificação com G6 (verde), playoffs do 7º ao 10º (amarelo) e Z4 (vermelho).

## Hospedar para a galera

Qualquer serviço que rode Node serve (Render, Railway, Fly.io, uma VPS). O banco é um arquivo SQLite em `DATA_DIR`, então use um disco persistente
(ou o banco volta zerado a cada deploy).
