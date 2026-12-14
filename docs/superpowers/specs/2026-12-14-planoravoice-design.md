# PlanoraVoice — modificador de voz (design)

Data: 2026-12-14

## Intenção

Um modificador de voz em tempo real "na pegada do Voicemod" para uso em jogos,
ligações e qualquer app que use microfone (Discord, WhatsApp Desktop, Zoom,
jogos). O dono quer começar simples — trocar a voz, escolher microfone e saída —
e deixar a base pronta para, no futuro, crescer para um produto maior.

## Objetivos

- Programa de desktop para **Windows** que pega o microfone, aplica a voz
  escolhida e envia o resultado para um dispositivo de saída escolhido.
- Funcionar em jogos e ligações enviando a voz para o **VB-Cable** (cabo de
  áudio virtual gratuito), **quase sem configuração**:
  - o instalador do PlanoraVoice baixa o VB-Cable do site oficial e abre o
    instalador da VB-Audio (o usuário clica "Install Driver" e "Sim");
  - com o PlanoraVoice aberto, o **microfone padrão do Windows passa a ser o
    "CABLE Output"**; ao sair, volta o microfone real. Apps em "Padrão"
    (maioria dos jogos, WhatsApp, Discord em "Default") já pegam a voz
    modificada.
- Painel escuro, moderno, no estilo Voicemod (visual próprio, sem usar marca
  ou arte do Voicemod), com **só**:
  - grade de vozes (um clique troca a voz na hora);
  - seletor de microfone (entrada);
  - seletor de saída;
  - interruptor "Modificador ligado" (desligado = voz normal passa direto);
  - interruptor "Ouvir minha voz" (retorno no fone, para testar).
- Vozes (12): Normal, Mulher, Homem Másculo, Homem Maduro, Bebê, Alien,
  Banana, Robô, Monstro, Esquilo, Demônio, Rádio.
- A voz **Mulher** é ajustada à amostra enviada pelo dono
  (`voice-preview.mp3`, voz feminina, tom médio ≈ 235 Hz, centroide
  espectral ≈ 1,6 kHz): o tom do usuário é levado para essa faixa e o timbre é
  equalizado em direção ao perfil espectral da amostra.
- Continuar processando com a janela minimizada / em segundo plano (durante o
  jogo).
- Instalador `.exe` gerado automaticamente no GitHub Actions.

## Não-objetivos (por agora)

Soundboard, gravação, atalhos globais, sliders de ajuste fino, vozes por IA,
macOS/Linux, atualização automática, assinatura de código, contas/pagamento,
driver de microfone virtual próprio.

## Anti-objetivos (falha mesmo que "funcione")

- Atraso perceptível na conversa (meta: ≤ ~60 ms somados pelo programa).
- Estouros, chiados altos ou clipping no ouvido de quem está do outro lado.
- Microfonia ao ligar "Ouvir minha voz".
- Parar de processar quando a janela perde o foco ou é minimizada.
- Painel poluído.
- Clonar a voz de pessoas reais/famosas (fora de escopo, decidido na conversa).

## Restrições

- Sem microfone virtual próprio: depende do VB-Cable. Driver próprio
  ("PlanoraVoice Microphone") é a fase 2 — exige CNPJ, certificado EV e
  assinatura da Microsoft; sem assinatura só roda em "modo de teste", que os
  anti-cheats recusam.
- O instalador do VB-Cable **não** é empacotado: os termos da VB-Audio pedem
  que o usuário veja o instalador deles e possa doar (e acordo acima de 10
  unidades). Por isso ele é baixado do site oficial e mostrado, não silencioso.
- O ambiente de desenvolvimento é Linux sem placa de vídeo nem acesso ao
  Windows; o `.exe` é construído num runner Windows do GitHub Actions.
- Sem assinatura de código: o Windows SmartScreen vai avisar na primeira
  execução ("Mais informações → Executar assim mesmo").

## Abordagens consideradas (voz Mulher)

1. **Efeito ajustado à amostra (DSP)** — qualquer PC, sem atraso, mas soa como
   "o usuário feminizado", não como a pessoa da amostra.
2. **IA zero-shot com a amostra como referência** — soa como a amostra, mas
   exige GPU NVIDIA, instalador de vários GB, 0,3–0,5 s de atraso e não pode ser
   testada aqui.
3. **Começar com a 1 e deixar espaço para a 2** — **escolhida pelo dono.**
   Todas as vozes funcionam já em qualquer PC; a arquitetura aceita um motor de
   IA no futuro.

Plataforma (escolha minha, apresentada ao dono): programa de desktop +
VB-Cable em vez de app no navegador (atalhos e foco em jogo, rodar na bandeja)
ou driver próprio (meses de trabalho, certificado pago).

## Como funciona

### Pilha

- **Electron** (Chromium + Node). O motor de áudio roda na página com a
  **Web Audio API**: `getUserMedia` (com cancelamento de eco, supressão de
  ruído e ganho automático desligados), um **AudioWorklet** para mudança de
  tom/formante, nós nativos (filtros, distorção, reverb, eco, modulação em anel)
  para o resto, e `AudioContext.setSinkId` para mandar o som à saída escolhida.
- `AudioContext` fixo em 48 kHz, `latencyHint: 'interactive'`.
- Sem frameworks de interface; HTML/CSS/JS puros.
- Testes com o `node:test` embutido; teste de integração do motor no Chromium
  do Playwright com `OfflineAudioContext`.

### Cadeia de áudio

```
Microfone → passa-alta 80 Hz → [AudioWorklet "voz": gate de ruído →
detector de tom → vocoder de fase com tom e formante independentes →
casamento de timbre (opcional)] → efeitos do preset (filtros, distorção,
anel, eco, reverb, camadas) → ganho → limitador → Saída (CABLE Input)
                                                └→ "Ouvir minha voz" → saída padrão do Windows
```

- **Vocoder de fase** (FFT 1024, sobreposição 4×, ≈ 21 ms): estima o envelope
  espectral por cepstro, "achata" o espectro, desloca o tom, e reaplica o
  envelope esticado pelo fator de formante. Assim tom e "corpo" da voz mudam
  separados (evita o efeito esquilo nas vozes que não são o Esquilo).
- **Detector de tom (YIN)** sobre o sinal subamostrado a 12 kHz; mantém a
  mediana do tom do usuário nos últimos segundos falados.
- **Tom-alvo adaptativo** (Mulher): fator = 235 Hz / mediana do usuário,
  limitado e suavizado, preservando a entonação. Antes de haver medida, usa
  +9 semitons.
- **Casamento de timbre** (Mulher): perfil de ~20 bandas (1/3 de oitava,
  100 Hz–8 kHz) extraído da amostra por um script de desenvolvimento e salvo em
  JSON; o worklet mede o perfil médio da saída e aplica uma correção suave
  (máx. ±8 dB) por banda. Só o perfil numérico entra no repositório — o mp3
  não.
- **Gate de ruído** no worklet para não amplificar chiado.
- **Limitador** (`DynamicsCompressor`) no fim de toda cadeia.
- "Ouvir minha voz" usa um segundo `AudioContext` na saída padrão, alimentado
  pela cadeia principal. Aviso para usar fone.

### Vozes (dados, não código)

Cada voz é um objeto em `presets.js`: nome, ícone, cor, motor (`'dsp'` hoje;
espaço para `'ai'` no futuro), tom, formante, efeitos. Pontos de partida, a
afinar ouvindo:

| Voz | Ideia |
|---|---|
| Normal | sem efeito |
| Mulher | tom-alvo 235 Hz, formante ×1,17, timbre casado com a amostra |
| Homem Másculo | −3 st, formante ×0,88, graves encorpados, leve saturação |
| Homem Maduro | −2 st, formante ×0,93, médio-grave quente, leve rouquidão, sala pequena |
| Bebê | +8 st, formante ×1,35, passa-alta, vibrato leve |
| Alien | +4 st, formante ×1,25, modulação em anel, chorus, reverb |
| Banana | +10 st, formante ×1,5, vibrato largo "borrachudo", brilho |
| Robô | modulação em anel ~60 Hz, filtro pente, saturação |
| Monstro | −7 st, formante ×0,75, distorção, reverb |
| Esquilo | +12 st, formante acompanha o tom |
| Demônio | −5 st + camada uma oitava abaixo, distorção, reverb escuro |
| Rádio | passa-faixa 300–3400 Hz, saturação, compressão |

### Programa (Electron)

- Uma janela (~980×640), tema escuro; fechar a janela esconde na **bandeja**
  (menu: Abrir / Sair). Instância única.
- `backgroundThrottling: false`; permissão de microfone liberada só para a
  própria página; `contextIsolation` ligado, sem `nodeIntegration`.
- Páginas servidas por protocolo próprio (`app://`) para o AudioWorklet
  carregar sem problemas de `file://`.
- Primeira execução: pede o microfone, lista dispositivos, **seleciona
  "CABLE Input" automaticamente** se existir. Se não existir (ex.: sem
  internet na instalação), mostra um aviso discreto com botão "Instalar
  VB-Cable" que faz o mesmo download + instalador da VB-Audio.
- **Microfone padrão automático**: ao iniciar, guarda o microfone padrão atual
  do Windows (papéis Console e Communications) e define "CABLE Output" como
  padrão; o PlanoraVoice captura o microfone real pelo ID, nunca pelo
  "padrão", para não fazer laço. Ao sair, restaura o original. Se o programa
  fechar de forma inesperada, restaura na próxima abertura (estado salvo em
  disco). Feito por um utilitário PowerShell com a interface COM
  `IPolicyConfig` do Windows (não documentada, mas estável desde o Vista).
  Pode ser desligado no código; não ganha botão no painel.
- Lembra voz, microfone, saída e interruptores entre execuções.
- Atualiza listas quando um dispositivo é conectado/desconectado; se o escolhido
  sumir, volta ao padrão e avisa.
- Medidor pequeno de nível do microfone ao lado do seletor (só retorno visual).

### Distribuição

- `electron-builder` → instalador NSIS x64, com script de instalação que
  detecta o VB-Cable e, se faltar, baixa o pacote do site oficial
  (vb-audio.com), extrai e abre `VBCABLE_Setup_x64.exe`.
- Workflow do GitHub Actions em runner Windows a cada push na branch de
  trabalho; o `.exe` fica como artefato do workflow para download.
- README em português: instalar o PlanoraVoice, instalar o VB-Cable,
  configurar Discord/jogo/WhatsApp, aviso do SmartScreen.

## Decisões minhas (o dono pode mudar)

- Só Windows (o dono não confirmou explicitamente).
- "Ouvir minha voz" toca na saída padrão do Windows (sem terceiro seletor).
- Fechar a janela esconde na bandeja em vez de sair.
- Medidor de nível do microfone e aviso do VB-Cable entram no painel.
- Cancelamento de eco / supressão de ruído do navegador desligados (Discord e
  afins já fazem o deles).
- A amostra `voice-preview.mp3` não é empacotada nem versionada; só o perfil
  extraído dela.
- Instalação do VB-Cable baixada (não embutida) e visível (não silenciosa).
- Troca automática do microfone padrão sem botão no painel.

## Adendo: Voz ElevenLabs

Pedido do dono depois da primeira versão: a voz Mulher "idêntica" ao áudio
que a ElevenLabs gerou para ele. Treinar uma cópia dessa voz continua fora
(é a voz de uma pessoa real, e os termos da ElevenLabs proíbem treinar com as
saídas dela). Em vez disso, o card **Voz ElevenLabs** usa o Voice Changer da
própria ElevenLabs com a chave da API do dono. A voz sai idêntica porque é a
ElevenLabs que a gera.

- Muda o não-objetivo "vozes por IA", mas só nesse card: é opcional e usa a
  conta do próprio usuário.
- A meta de atraso (≤ ~60 ms) vale para as vozes locais. A API não tem Voice
  Changer em tempo real (é por arquivo, com resposta em streaming), então o
  card trabalha por frases:
  - detecta fala e pausas, com um limiar que se adapta ao ruído de fundo;
  - envia cada frase (até 4 s, em PCM 16 kHz);
  - toca a resposta (PCM 24 kHz) assim que ela começa a chegar.

  O painel avisa do atraso e do uso de créditos antes de conectar.
- Com a fila atrasada, a frase mais antiga que ainda espera é descartada (no
  máximo 2 esperando), para o atraso não crescer.
- A chave fica só no processo principal. No disco, ela só é gravada se o
  sistema puder criptografá-la (safeStorage, DPAPI no Windows); se não puder,
  fica só na memória. A página nunca a recebe de volta.
- Chave, créditos, permissão ou voz com problema param os envios até o
  usuário reconfigurar; uma falha de rede só pula aquela frase.
- Testado sem conta real: `test/e2e/electron-elevenlabs.mjs` abre o programa
  contra um servidor ElevenLabs simulado.

## Fica a cargo de quem construir

Valores finos de cada voz, desenho dos ícones/cores, estrutura de pastas,
nome exato dos arquivos, detalhes do workflow.
