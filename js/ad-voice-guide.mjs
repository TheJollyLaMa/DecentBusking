export const MAX_READING_BYTES = 4 * 1024 * 1024;
export const MAX_READING_SECONDS = 120;

// Only these character traits go to Voice Design, never names, a script, or reference recordings.
export const CHARACTER_TRAITS = {
  age: ['mature adult', 'young adult', 'middle-aged adult', 'older adult'],
  tone: ['warm and resonant', 'bright and airy', 'low and gravelly', 'clear and crisp', 'soft and intimate'],
  pace: ['unhurried with thoughtful pauses', 'steady and precise', 'lively and quick', 'slow and dreamlike'],
  mood: ['curious and playful', 'reflective and mysterious', 'calm and reassuring', 'joyful and amused', 'bold and dramatic'],
};

export function characterDescription(traits) {
  if (!traits || Object.keys(traits).length !== Object.keys(CHARACTER_TRAITS).length ||
      Object.entries(CHARACTER_TRAITS).some(([key, options]) => !options.includes(traits[key]))) {
    throw new Error('Choose age, tone, pace and mood for an original character, not the name or likeness of a real person.');
  }
  return `An original ${traits.age} storyteller. ${traits.tone} voice, ${traits.pace}, ${traits.mood}. Clear studio sound.`;
}

export const VOICE_DELIVERIES = Object.freeze({
  documentary: { label: 'Observant documentary', speed: 0.9, stability: 0.7, style: 0.25,
    direction: 'hushed, curious and playful; notice what is on screen and leave space for discovery' },
  calm: { label: 'Warm invitation', speed: 0.95, stability: 0.65, style: 0.15,
    direction: 'warm and welcoming, as if inviting one friend rather than selling to a crowd' },
  warm: { label: 'Warm & unhurried', speed: 0.85, stability: 0.45, style: 0.3,
    direction: 'relaxed, warm and unhurried, like a late-night story for one friend; let each sentence land before the next' },
  storyteller: { label: 'Intimate storyteller', speed: 0.9, stability: 0.6, style: 0.35,
    direction: 'conversational and intimate, with deliberate pauses and a gentle sense of wonder' },
  playful: { label: 'Playful discovery', speed: 1, stability: 0.5, style: 0.4,
    direction: 'lightly amused and curious, never rushed or shouting' },
  announcement: { label: 'Clear announcement', speed: 1, stability: 0.75, style: 0.1,
    direction: 'clear and measured; emphasize the concrete next step without hype' },
  celebration: { label: 'Joyful celebration', speed: 1.05, stability: 0.55, style: 0.4,
    direction: 'bright and delighted, leaving space for music and reactions' },
});

export const VOICE_READING = `Take a moment. Listen to the room around you. There is no hurry.
Somewhere nearby, a small idea is beginning to grow. Perhaps it is a song, a drawing, or a project someone has been quietly building.
Today, we are going to meet the people behind it. We will look at what they have made, how it works, and where a little help could make a difference.
Here is our newcomer. They pause, look around, and choose a place to begin. One clear step at a time. That is enough.
A name appears on the screen. Then a picture. Now the idea has a home, and the person who made it can invite others inside.
Not everything happens at once. Some steps need a review. Some need a decision. We will say which is which, and leave time to see the result.
And there it is. A small success, shared with friends. Rather wonderful, really.
If this feels like your kind of place, come and explore. Bring your curiosity. Bring something you care about. There is room for another voice.
For now, we will leave the music to carry us out. Thank you for listening.`;
