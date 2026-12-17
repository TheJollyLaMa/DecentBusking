const allowedUrls = new Set([
  'https://thejollylama.github.io/DecentCanopy/',
  'https://a-decent-agency.github.io/DecentJukebox/',
  'https://a-decent-agency.github.io/DVert/',
  'https://a-decent-agency.github.io/DBuskRadio/',
  'https://a-decent-agency.github.io/DMTv/',
  'https://thejollylama.github.io/DecentCalendar/',
  'https://a-decent-agency.github.io/',
]);

const languages = ['en', 'fr', 'es'];

export function validateProjectPathways(pathways, topics) {
  const topicIds = new Set(topics.map(topic => topic.id));
  if (!Array.isArray(pathways?.projects) || !Array.isArray(pathways.routes)) {
    throw new Error('Invalid project pathways');
  }
  const projects = new Map();
  for (const project of pathways.projects) {
    if (typeof project.id !== 'string' || typeof project.name !== 'string' ||
        !allowedUrls.has(project.url) || projects.has(project.id) ||
        languages.some(language => typeof project.copy?.[language]?.label !== 'string' ||
          typeof project.copy?.[language]?.reason !== 'string')) {
      throw new Error('Invalid project pathway');
    }
    projects.set(project.id, project);
  }
  if (pathways.routes.some(route => !topicIds.has(route.topic) || !projects.has(route.project))) {
    throw new Error('Invalid project pathway route');
  }
  return pathways;
}

export function recommendProject(pathways, matches, alreadyRecommended, language = 'en') {
  if (alreadyRecommended) return null;
  const matchedTopics = new Set(matches.filter(match => match.weight > 0).map(match => match.topic.id));
  const route = pathways.routes.find(item => matchedTopics.has(item.topic));
  if (!route) return null;
  const project = pathways.projects.find(item => item.id === route.project);
  const copy = project.copy[language] || project.copy.en;
  return { id: project.id, name: project.name, url: project.url, ...copy };
}
