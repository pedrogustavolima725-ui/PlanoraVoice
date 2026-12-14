# PlanoraVoice

Modificador de voz em tempo real para Windows. Funciona em jogos, Discord,
WhatsApp, chamadas e qualquer programa que use microfone.

Vozes: **Normal, Mulher, Homem Másculo, Homem Maduro, Bebê, Alien, Banana,
Robô, Monstro, Esquilo, Demônio e Rádio**.

## Baixar e instalar

1. Abra a aba **Actions** do repositório, clique na execução mais recente de
   **Instalador Windows** e baixe o artefato **PlanoraVoice-Setup**.
2. Descompacte o `.zip` e abra `PlanoraVoice-Setup-<versão>.exe`.
3. O Windows pode mostrar "O Windows protegeu o computador" (o app ainda não
   tem assinatura digital). Clique em **Mais informações → Executar assim
   mesmo**.
4. Durante a instalação, o PlanoraVoice baixa o **VB-Cable** do site oficial
   da VB-Audio (é o cabo de áudio virtual que leva a sua voz modificada para
   os outros programas) e abre o instalador dele:
   - clique em **Sim** no aviso do Windows;
   - clique em **Install Driver**;
   - se o Windows pedir, reinicie o computador.

   Se o VB-Cable já estiver instalado, esse passo é pulado. Se você cancelar,
   dá para instalar depois pelo botão **Instalar VB-Cable** dentro do app.

O VB-Cable é um software da VB-Audio distribuído como *donationware*. Se ele
for útil para você, considere apoiar o autor em https://vb-audio.com/Cable/.

## Como usar

1. Abra o PlanoraVoice.
2. Escolha a voz clicando no card.
3. No rodapé:
   - **Microfone**: o seu microfone de verdade;
   - **Saída**: deixe em **CABLE Input** (é o que manda a voz para os outros
     programas).
4. **Ouvir minha voz** liga o retorno no seu fone, para você se escutar.
5. **Modificador** liga e desliga o efeito sem fechar o app.

Enquanto o PlanoraVoice está aberto, ele troca o **microfone padrão do
Windows** para o *CABLE Output*. Assim, Discord, jogos e WhatsApp que usam o
microfone padrão já recebem a voz modificada sem você mexer em nada. Ao sair
do app (clique com o botão direito no ícone perto do relógio → **Sair**), o microfone padrão volta a ser o
seu.

Fechar a janela no **X** só esconde o app na bandeja: a voz continua
funcionando. Para encerrar de vez, clique com o botão direito no ícone da bandeja e escolha **Sair**.

Desligar ou reiniciar o computador com o PlanoraVoice aberto também devolve o
seu microfone. Se faltar energia ou o app travar e o Windows continuar com o
*CABLE Output* como microfone, basta abrir o PlanoraVoice uma vez: ele
corrige sozinho.

### Se algum programa não pegar a voz

Nas configurações de voz do programa, escolha como microfone **Padrão** ou
**CABLE Output (VB-Audio Virtual Cable)**.

- **Discord**: Configurações → Voz e vídeo → Dispositivo de entrada.
- **WhatsApp Desktop**: Configurações → Chamadas → Microfone.
- **Jogos**: normalmente usam o padrão do Windows; se o jogo tiver opção de
  microfone, escolha *CABLE Output*.

## Para desenvolvedores

```bash
npm install
```

```bash
npm start
```

```bash
npm test
```

```bash
npm run test:e2e
```

O instalador é gerado no Windows com `npm run dist` (o workflow
`.github/workflows/build-windows.yml` faz isso a cada push).

Estrutura:

- `src/audio/dsp/`: processamento de sinal (vocoder de fase com tom e
  formante independentes, detector de tom, noise gate, casamento de timbre).
- `src/audio/presets.js`: as vozes.
- `src/audio/profiles/mulher.js`: perfil numérico da voz Mulher, gerado com
  `scripts/analyze-voice.mjs` a partir da amostra de referência.
- `src/index.html`, `src/app.js`, `src/styles.css`: o painel.
- `electron/`: janela, bandeja, troca do microfone padrão e instalação do
  VB-Cable.
