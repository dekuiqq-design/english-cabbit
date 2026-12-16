// Pool of conversation topics. 3 are picked at random before each session.
export const TOPICS = [
  { emoji: "🍳", title: "Food you grew up with", prompt: "Dishes from childhood, family recipes and what the learner cooks now." },
  { emoji: "✈️", title: "A trip to remember", prompt: "The most memorable trip the learner has taken and what made it special." },
  { emoji: "🎬", title: "Movies and series", prompt: "A film or series the learner watched recently and would recommend (or not)." },
  { emoji: "💼", title: "Your ideal job", prompt: "What a perfect workday looks like and what matters most in a job." },
  { emoji: "🧑‍💻", title: "Job interview practice", prompt: "Act as a friendly interviewer for a product designer role: ask about experience, projects, strengths and challenges, one question at a time." },
  { emoji: "🎨", title: "Design you love", prompt: "Apps, websites or everyday objects with great design and why they work." },
  { emoji: "📱", title: "Phone habits", prompt: "How the learner uses their phone, favourite apps and screen time." },
  { emoji: "🏙️", title: "Your city", prompt: "The learner's city: best places, what to show a visitor, what could be better." },
  { emoji: "🏋️", title: "Sport and staying active", prompt: "Sport, workouts and how the learner keeps fit." },
  { emoji: "📚", title: "Learning new skills", prompt: "A skill the learner is learning now or wants to learn, and how they learn best." },
  { emoji: "🎧", title: "Music", prompt: "Music the learner listens to, concerts, and songs connected to memories." },
  { emoji: "🌍", title: "Living abroad", prompt: "Would the learner like to live in another country? Where and why?" },
  { emoji: "🤖", title: "AI in everyday life", prompt: "How AI tools change work and daily life, good sides and worries." },
  { emoji: "☕", title: "A perfect weekend", prompt: "What the learner's ideal weekend looks like, from morning to night." },
  { emoji: "🐶", title: "Pets and animals", prompt: "Pets the learner has or would like to have, funny animal stories." },
  { emoji: "🛍️", title: "Shopping habits", prompt: "Online vs offline shopping, best and worst purchases." },
  { emoji: "🎮", title: "Games", prompt: "Video games, board games or games from childhood." },
  { emoji: "📖", title: "Books and podcasts", prompt: "A book, article or podcast that changed how the learner thinks." },
  { emoji: "🏠", title: "Home sweet home", prompt: "The learner's home, their favourite corner and their dream home." },
  { emoji: "🎉", title: "Celebrations", prompt: "Holidays and traditions the learner celebrates and how." },
  { emoji: "💡", title: "A side project idea", prompt: "A product or business idea the learner has, how it could work and who it is for." },
  { emoji: "⏰", title: "Daily routine", prompt: "The learner's typical day and what they would change about it." },
  { emoji: "🧳", title: "Dream destination", prompt: "A place the learner dreams of visiting and what they would do there." },
  { emoji: "👥", title: "Friends and people", prompt: "What makes a good friend, and a person who influenced the learner." },
  { emoji: "🌱", title: "Healthy habits", prompt: "Sleep, food and small habits that make the learner feel better." },
  { emoji: "💸", title: "Money and saving", prompt: "Saving vs spending, budgeting tips, what is worth paying for." },
  { emoji: "🚗", title: "Getting around", prompt: "Transport in the learner's city, cars, bikes, public transport." },
  { emoji: "🧠", title: "Productivity", prompt: "How the learner plans their time, tools they use, fighting procrastination." },
  { emoji: "🌦️", title: "Seasons and weather", prompt: "Favourite season, how the weather affects mood and plans." },
  { emoji: "📸", title: "Photos and memories", prompt: "A favourite photo and the story behind it." },
  { emoji: "🗣️", title: "Learning languages", prompt: "The learner's experience learning English: what helped, what was hard." },
  { emoji: "🏆", title: "Proud moments", prompt: "An achievement the learner is proud of and how they got there." },
  { emoji: "🔮", title: "Five years from now", prompt: "Where the learner sees themselves in five years, plans and dreams." },
  { emoji: "🍕", title: "Eating out", prompt: "Favourite restaurants and cafés, cooking vs ordering food." },
  { emoji: "🎭", title: "Hobbies", prompt: "What the learner does in free time and a hobby they want to try." },
  { emoji: "🏞️", title: "Nature and outdoors", prompt: "Hiking, the sea or mountains, favourite places in nature." },
  { emoji: "📰", title: "Something interesting you read", prompt: "An interesting fact, article or post the learner saw recently (avoid heavy politics)." },
  { emoji: "🤝", title: "Teamwork", prompt: "Working in a team, a great colleague, handling disagreements at work." },
  { emoji: "🛠️", title: "Fixing a problem", prompt: "A recent problem the learner solved, at work or at home, and how." },
  { emoji: "🎁", title: "Best gift ever", prompt: "The best gift the learner gave or received and why it mattered." },
  { emoji: "🧭", title: "Tough decisions", prompt: "How the learner makes big decisions, an example of a hard choice." },
  { emoji: "😂", title: "Funny stories", prompt: "A funny or awkward situation that happened to the learner." },
  { emoji: "🌐", title: "Social media", prompt: "Which social networks the learner uses, pros and cons." },
  { emoji: "🏫", title: "School and university", prompt: "School memories, favourite subjects, what education should change." },
  { emoji: "🎯", title: "Goals for this month", prompt: "What the learner wants to achieve this month and the first steps." },
];

export function pickRandom(n, exclude = []) {
  const pool = TOPICS.filter((t) => !exclude.includes(t.title));
  const src = pool.length >= n ? pool : TOPICS.slice();
  for (let i = src.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [src[i], src[j]] = [src[j], src[i]];
  }
  return src.slice(0, n);
}
