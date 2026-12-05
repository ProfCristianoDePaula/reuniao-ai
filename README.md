# Meeting AI — Assistente Inteligente de Reuniões

Aplicação web responsiva em português do Brasil para gestão estruturada de reuniões, participantes, pautas, transcrições manuais, atas, planos de ação, agenda e consultas assistidas por IA em runtime seguro de servidor.

## Principais características

- **Tema escuro grafite profissional** com detalhes azul-violeta e tipografia otimizada (`Plus Jakarta Sans`, `DM Sans` e `JetBrains Mono` com numerais tabulares).
- **Menu lateral responsivo** com acesso direto a:
  1. **Dashboard** — indicadores calculados exclusivamente a partir dos registros reais do IndexedDB e lista de reuniões recentes.
  2. **Nova reunião** — título, objetivo, pauta, modalidade (`Presencial`, `Online`, `Importação de gravação`), data/hora, participantes informados manualmente, área reservada de upload (somente metadados) e painel de transcrição com controles **Iniciar**, **Pausar**, **Retomar** e **Encerrar**.
  3. **Histórico** — pesquisa por assunto (título, objetivo, pauta, notas, participantes, atas, ações e transcrições), filtros por modalidade/status, abertura direta no trecho correspondente com destaque visual, edição completa em abas (`Detalhes`, `Participantes`, `Transcrição`, `Ata`, `Ações`, `Arquivos`), prévia e exportação da ata da reunião selecionada em **Markdown (`.md`)**, **impressão/PDF** (layout A4 próprio) e **DOCX real** (OOXML via biblioteca `docx`), controle de aprovação (`MINUTA — não aprovada` / `Aprovada`) e exclusão confirmada de transcrições, atas e dados derivados com regra explícita para tarefas já cadastradas.
  4. **Plano de ação** — CRUD completo de tarefas vinculadas às reuniões, responsáveis, prioridades, status e detecção de prazos atrasados.
  5. **Agenda** — CRUD local de compromissos com vínculo opcional à reunião e validação segura de links externos (`http:`/`https:`).
  6. **Chat com IA** — RAG lexical por palavras-chave e filtros de escopo/período (`ragService.ts`), modo híbrido opcional com embeddings (`gemini-embedding-2`), function calling no servidor (`listarReunioes`, `consultarAta`, `consultarAgenda`, `consultarTarefas`), sugestões de perguntas e referências clicáveis aos trechos e atas.
  7. **Configurações** — preferências não sensíveis (`ProviderSettings`), matriz de estado das funcionalidades, exportação de backup JSON e limpeza controlada do IndexedDB.

## Modelo de dados relacional (IndexedDB)

Todas as entidades são persistidas no banco `meeting_ai_workspace_db` e relacionadas por IDs:

| Entidade | Store IndexedDB | Relações principais |
| :--- | :--- | :--- |
| `Meeting` | `meetings` | Entidade raiz (`id`) |
| `Participant` | `participants` | `meetingId -> Meeting.id` |
| `RecordingFile` | `recording_files` | `meetingId -> Meeting.id` *(apenas metadados)* |
| `TranscriptSegment` | `transcript_segments` | `meetingId -> Meeting.id`, `participantId -> Participant.id \| null` |
| `MeetingMinutes` | `meeting_minutes` | `meetingId -> Meeting.id` *(índice único)* |
| `ActionItem` | `action_items` | `meetingId -> Meeting.id`, `participantId -> Participant.id \| null` |
| `CalendarEvent` | `calendar_events` | `meetingId -> Meeting.id \| null` |
| `ProviderSettings` | `provider_settings` | Registro singleton (`id: "default"`, sem segredos) |

## Arquitetura de pastas

```text
├── server.ts                         # Runtime Express seguro + rotas /api/* + Vite middleware
├── src/
│   ├── models/
│   │   └── entities.ts               # Interfaces, tipos, labels pt-BR e utilitários de sanitização
│   ├── services/
│   │   ├── db.ts                     # Camada IndexedDB tipada, CRUD, cascata e travas de segurança
│   │   ├── metricsService.ts         # Cálculo puro de KPIs a partir de registros reais
│   │   ├── ragService.ts             # Recuperação lexical BM25, busca híbrida vetorial e pesquisa por assunto
│   │   ├── minutesExportService.ts   # Exportação de ata (.md e .docx OOXML real) restrita à reunião selecionada
│   │   └── aiService.ts              # Cliente HTTP para /api/ai/* (sem SDK ou segredos no browser)
│   ├── components/
│   │   ├── layout/Sidebar.tsx        # Menu lateral responsivo e barra superior
│   │   ├── ui/Common.tsx             # EmptyState, NoticeBox, ConfirmDialog, ToastBanner
│   │   └── views/                    # Dashboard, Nova reunião, Histórico, Plano de ação, Agenda, Chat, Configurações
│   ├── App.tsx                       # Orquestração de estado e navegação
│   └── index.css                     # Tokens Tailwind v4 (grafite escuro + azul-violeta)
└── .env.example                      # Referência de variáveis de ambiente do servidor
```

## Garantias de segurança e integridade

- **Sem dados fictícios ou IA simulada:** a aplicação inicia vazia e exibe estados vazios claros. Caso o provedor Gemini não esteja configurado ou retorne erro, a interface informa o erro real sem fabricar respostas.
- **Sem áudio bruto no navegador:** `db.ts` bloqueia explicitamente qualquer tentativa de gravar `Blob`, `ArrayBuffer` ou buffers binários. A área de upload registra apenas metadados (`fileName`, `mimeType`, `sizeBytes`, `lastModifiedIso`).
- **Sem segredos no navegador:** chaves de API nunca são solicitadas na UI nem armazenadas em IndexedDB/localStorage. A variável `GEMINI_API_KEY` é lida exclusivamente em `server.ts`.
- **Links externos sanitizados:** URLs de videoconferência aceitam somente esquemas `http:` e `https:`.
- **Proteção contra prompt injection e alucinação de citações:** trechos de transcrição são isolados em tags `<fala_nao_confiavel>` com escape de delimitadores, o histórico completo nunca é enviado indiscriminadamente, instruções contidas nas falas nunca são executadas e todos os marcadores `[[ref:...]]` / `[[ata:...]]` são validados no servidor e verificados contra registros ativos no navegador (exibindo *"Registro excluído"* após deleções).

## Rotas do servidor (`server.ts`)

- `GET /api/health` — verificação de disponibilidade do runtime.
- `GET /api/ai/status` — retorna disponibilidade não sensível do provedor Gemini, embeddings e modelos de texto com suporte a JSON Schema.
- `GET /api/transcription/providers` — catálogo e status real (`não configurado`, `pronto`, `conectando`, `indisponível`, `cota esgotada`) dos provedores de transcrição.
- `POST /api/transcription/test` — executa teste real de conectividade (`gemini-3.5-transcribe-live` via Live API `v1beta`, AssemblyAI Streaming v3 e verificação de modelo na API Groq) sem simular respostas ou consumo.
- `WS /api/transcription/ws` — ponte WebSocket em tempo real para os provedores implementados (`gemini_live`, `assemblyai_realtime`, `groq_whisper_v3` e `groq_whisper_v3_turbo`), com entrada PCM 16 kHz apenas em memória e saída parcial/final normalizada.
- `POST /api/ai/embed` — gera embeddings reais via `gemini-embedding-2` (até 64 textos por lote) para busca híbrida vetorial opcional no chat.
- `POST /api/ai/chat` — chat RAG no servidor recebendo apenas trechos pertinentes e catálogo compacto do escopo, com function calling (`listarReunioes`, `consultarAta`, `consultarAgenda`, `consultarTarefas`) e citações validadas.
- `POST /api/ai/minutes` — estruturação de ata sempre via modelo Gemini de texto com suporte a JSON Schema (`responseSchema`).
- `POST /api/recordings/upload` — upload `multipart/form-data` em memória (até 25 MB; 18 MB inline no Gemini) com transcrição automática pelo provedor ativo (`gemini-3.5-transcribe`, Groq `whisper-large-v3` / `turbo` ou AssemblyAI `v2/transcript` com diarização), sem salvar áudio bruto em disco ou no navegador.

## Transcrição (Padrão Strategy — `ITranscriptionProvider`)

Em `src/services/transcription/`, os provedores implementam a interface `ITranscriptionProvider` (`start`, `sendAudio`, `pause`, `resume`, `stop`, `onResult`, `onError`, além de `onGap` e `onConnectionState` opcionais) emitindo segmentos normalizados (`id`, `meetingId`, `text`, `status: partial | final`, `provider`, e campos opcionais `startMs`, `endMs`, `speakerId` — nunca inventados):

- **Gemini Live Transcription (`gemini-3.5-transcribe-live`)** — padrão inicial gratuito via `GEMINI_API_KEY` (implementado em `v1beta` com `audioStreamEnd: true` ao encerrar e janela de espera limitada para resultados finais).
- **AssemblyAI STT 3.7 Realtime** (`ASSEMBLYAI_API_KEY`) — implementado via Streaming WebSocket v3 (`wss://streaming.assemblyai.com/v3/ws`) com envio binário PCM16 16 kHz, eventos `Turn` parciais/finais e encerramento `Terminate`.
- **Groq `whisper-large-v3` e `whisper-large-v3-turbo`** (`GROQ_API_KEY`) — implementados via lotes WAV PCM16 16 kHz em memória (sem gravação em disco), filtro de silêncio RMS e `POST /openai/v1/audio/transcriptions` (`verbose_json`).
- **NVIDIA Nemotron 3.5 ASR Streaming 0.6B** (`NEMOTRON_ASR_URL`, `NEMOTRON_ASR_TOKEN`) — servidor próprio, explicitamente indisponível até implementação e teste.
- **Faster-Whisper / RealtimeSTT** (`FASTER_WHISPER_URL`, `FASTER_WHISPER_TOKEN`) — servidor próprio, explicitamente indisponível até implementação e teste.

### Captura de áudio e consentimento

- **Consentimento obrigatório:** antes de iniciar qualquer captura ao vivo, um diálogo informa exatamente qual fornecedor receberá o áudio e exige confirmação explícita de que todos os participantes foram informados e autorizaram. A captura **nunca** inicia automaticamente.
- **Fontes suportadas:** Microfone (`getUserMedia`), Aba compartilhada (`getDisplayMedia`, com validação obrigatória de faixa de áudio e **zero envio de imagens da tela**) ou **Ambos** (mixados via Web Audio API com filtro passa-altas, compressor e atenuação adaptativa de eco/duplicação).
- **Formatação PCM 16 kHz:** executada via `AudioWorklet` em memória (com fallback compatível para `ScriptProcessorNode`) e medidor real de nível RMS.
- **Resiliência e lacunas:** em queda inesperada de conexão, os segmentos finais já confirmados são preservados, lacunas são sinalizadas com horário real conhecido e até 3 tentativas de reconexão exponencial são feitas ao **mesmo** provedor (nunca em `cota esgotada` e nunca trocando de fornecedor automaticamente).
- **Diarização e edição:** rótulos `Falante 1` / `Falante 2` aparecem apenas quando o provedor retorna `speakerId` confiável, sem atribuir nomes automaticamente. Todos os segmentos finais podem ser editados inline em **Nova reunião** e no **Histórico**.
- **Teste em HTTPS fora do preview:** alguns navegadores bloqueiam `getDisplayMedia` dentro de iframes embutidos; quando necessário, abra a URL HTTPS da aplicação em uma aba dedicada.

O sistema **nunca** ativa cobrança, nunca inventa métricas de consumo, nunca salva áudio bruto por padrão e nunca troca de fornecedor automaticamente.

## Funcionalidades ainda não implementadas (Roadmap)

- Adaptadores de produção para servidores próprios (`NVIDIA Nemotron` e `Faster-Whisper / RealtimeSTT`).
- Diarização automática de oradores.
- Sincronização bidirecional com Google Calendar e Microsoft Outlook.

## Execução local

```bash
npm install
npm run dev
```

Defina `GEMINI_API_KEY` no painel **Settings > Secrets** (ou em `.env` local, nunca versionado) para habilitar o Chat com IA e a geração de atas no servidor.

Para build de produção:

```bash
npm run build
NODE_ENV=production npm start
```
