"use client";

import { useEffect } from "react";
import { motion } from "framer-motion";
import { useSpeech } from "@/lib/useSpeech";
import { useLocalVoice } from "@/lib/useLocalVoice";
import { IconMic } from "./icons";

export interface MicState {
  listening: boolean;
  interim: string;
}

/**
 * Dictation button. When one of the owner's machines can turn speech into text (faster-whisper, rule 135), it records
 * and sends the recording there: nothing goes to a speech service. Otherwise it falls back to the browser's own speech
 * recognition (Web Speech API), when the browser has one. Renders nothing when neither is possible.
 */
export default function MicButton({
  onFinal,
  onState,
  size = 10,
}: {
  onFinal: (text: string) => void;
  onState?: (state: MicState) => void;
  size?: 8 | 9 | 10;
}) {
  const local = useLocalVoice(onFinal);
  const speech = useSpeech(local.available ? () => {} : onFinal);
  const useLocal = local.available;
  const listening = useLocal ? local.state === "recording" : speech.listening;
  const interim = useLocal ? "" : speech.interim;

  useEffect(() => {
    onState?.({ listening, interim });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onState identity is not load-bearing
  }, [listening, interim]);

  if (!useLocal && !speech.supported) return null;

  const dim = size === 8 ? "h-8 w-8" : size === 9 ? "h-9 w-9" : "h-10 w-10";
  const working = useLocal && local.state === "working";
  const title = useLocal
    ? listening
      ? `Recording ${local.secs}s: press again to stop`
      : working
        ? "Turning it into text on your machine…"
        : local.error
          ? local.error
          : "Speak instead of typing: turned into text on your own machine, not by a speech service"
    : listening
      ? "Stop dictation"
      : "Speak instead of typing (the browser's own speech recognition)";
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <motion.button
        type="button"
        whileTap={{ scale: 0.9 }}
        onClick={useLocal ? local.toggle : speech.toggle}
        disabled={working}
        aria-label={listening ? "Stop dictation" : working ? "Turning speech into text" : "Dictate with microphone"}
        aria-pressed={listening}
        title={title}
        className={`flex ${dim} shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors disabled:cursor-wait ${
          listening ? "mic-live bg-neon-rose text-white" : working ? "animate-pulse text-ink" : local.error ? "text-neon-rose hover:bg-white/[0.06]" : "text-ink-dim hover:bg-white/[0.06] hover:text-ink"
        }`}
      >
        {listening && useLocal ? <span className="font-mono text-[10px] font-semibold">{local.secs}s</span> : <IconMic />}
      </motion.button>
    </span>
  );
}
