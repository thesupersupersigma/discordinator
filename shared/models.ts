// Guesses from a model's id, for both the server and the panel. The owner can always override them.

/** Can see pictures. */
export const LOOKS_VISION = /claude-(?!2|instant)|gpt-(?:4o|4\.1|4-turbo|5)|chatgpt|\bo[34]\b|gemini|gemma-?[34]|grok-(?:4|vision|2-vision)|vision|(?:^|[-_./])vl(?:m)?(?:$|[-_.\d])|qwen[\d.]*-?vl|qvq|omni|llava|pixtral|llama-?4|mistral-(?:small-3|medium-3)|internvl|glm-[\d.]+v|kimi-vl|phi-[\d.]+-(?:vision|multimodal)/i;
/** Turns speech into text. */
export const LOOKS_STT = /whisper|transcri|speech-?to-?text|(?:^|[-_./])(?:asr|stt)(?:$|[-_.\d])|voxtral|parakeet|canary-/i;
