declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    output?: number;
    active?: boolean;
    input?: number;
    rate?: number;
    semitones?: number;
    tonalityHz?: number;
    formantSemitones?: number;
    formantCompensation?: boolean;
    formantBaseHz?: number;
    loopStart?: number;
    loopEnd?: number;
  }

  export interface StretchNode extends AudioWorkletNode {
    /** Current playback position in the node's input buffer, in seconds. */
    inputTime: number;
    setUpdateInterval(seconds: number, callback?: (value: number) => void): Promise<void>;
    schedule(change: StretchSchedule): Promise<StretchSchedule>;
    start(
      when?: number | StretchSchedule,
      offset?: number,
      duration?: number,
      rate?: number,
      semitones?: number,
    ): Promise<unknown>;
    stop(when?: number): Promise<void>;
    addBuffers(buffers: Float32Array[], transfer?: Transferable[]): Promise<number>;
    dropBuffers(toSeconds?: number): Promise<unknown>;
    latency(): Promise<number>;
    configure(config: Record<string, unknown>): Promise<void>;
  }

  export interface StretchOptions {
    numberOfInputs?: number;
    numberOfOutputs?: number;
    outputChannelCount?: number[];
    channelCount?: number;
  }

  export default function SignalsmithStretch(ctx: BaseAudioContext, options?: StretchOptions): Promise<StretchNode>;
}
