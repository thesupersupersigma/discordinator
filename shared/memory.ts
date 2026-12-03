// What server profiles and people notes are made of: key → [title, what the model is told to write there].
export const SERVER_SECTIONS: Record<string, [string, string]> = {
  about: ["What it's about", "what the server is about"],
  channels: ["Channels", "what each channel is for"],
  topics: ["Topics", "recurring topics"],
  jokes: ["Running jokes", "running jokes and memes"],
  slang: ["Slang & emoji", "slang and emoji people here use"],
  tone: ["Tone", "how people talk to each other"],
  rules: ["Rules", "rules and pinned info"],
};

// What a new persona sheet starts as. "Age range" and "Timezone" are read by the app; the rest goes to the model as written.
export const PERSONA_TEMPLATE = `Nickname / vibe:
Age range: (18+ or leave empty)
Timezone: (like America/Chicago; the schedule uses it)
Hobbies / games:
Opinions:
Backstory:
Typing quirks:
Never talks about:
`;

export const PERSON_SECTIONS: Record<string, [string, string]> = {
  into: ["Into", "what they talk about and like: games, hobbies, topics they bring up"],
  talks: ["How they talk", "slang, emoji, typical message length, humour"],
  friends: ["Jokes around with", "who they usually joke around with in this chat"],
  jokes: ["Running jokes", "running jokes they're part of"],
  said: ["Asked or told you", "things they asked or told ACCOUNT"],
  told: ["You told them", "what ACCOUNT told them about itself"],
};
