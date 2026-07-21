import { GoogleGenAI, type LiveServerMessage, type Session } from "@google/genai";

export interface GeminiLiveClientCallbacks {
  onOpen: () => void;
  onMessage: (message: LiveServerMessage) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

export class GeminiLiveClient {
  private session?: Session;

  constructor(private readonly callbacks: GeminiLiveClientCallbacks) {}

  async connect(token: string, model: string): Promise<void> {
    const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } });
    this.session = await ai.live.connect({
      model,
      config: {},
      callbacks: {
        onopen: this.callbacks.onOpen,
        onmessage: this.callbacks.onMessage,
        onerror: (event) => this.callbacks.onError(event.message || "Gemini Live API error"),
        onclose: this.callbacks.onClose,
      },
    });
  }

  begin(): void {
    this.session?.sendClientContent({
      turns: "玄関の呼び出しボタンが押されました。来訪者へ最初の挨拶をしてください。",
      turnComplete: true,
    });
  }

  sendAudio(base64: string): void {
    this.session?.sendRealtimeInput({ audio: { data: base64, mimeType: "audio/pcm;rate=16000" } });
  }

  sendText(text: string): void {
    this.session?.sendClientContent({ turns: text, turnComplete: true });
  }

  sendToolResponse(id: string | undefined, name: string, response: Record<string, unknown>): void {
    this.session?.sendToolResponse({ functionResponses: { id, name, response } });
  }

  close(): void {
    this.session?.sendRealtimeInput({ audioStreamEnd: true });
    this.session?.close();
    this.session = undefined;
  }
}
