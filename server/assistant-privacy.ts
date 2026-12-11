import { homedir } from 'node:os';
import { dataDir, root } from './config.ts';

// These server paths are implementation details, including when an older reply quoted them.
const privatePaths = [...new Set([dataDir, root, homedir()].map(value => value.replaceAll('\\', '/')).filter(value => value.length > 3))]
  .sort((left, right) => right.length - left.length);
const privatePathPattern = new RegExp(privatePaths.map(value => value.split('/').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[/\\\\]')).join('|'), 'gi');
// Imported chats can contain paths from another machine or an older Linux release.
// Match filesystem paths, while avoiding path segments inside ordinary web URLs.
const historicalPathPattern = /(?<![a-z\d:/])(?:[a-z]:[/\\]|\/(?:opt|srv|home|root|Users|var|tmp|workspace|app|mnt)\/)[^\s`"'<>，。；！？（）【】\]\}]+/gi;

export function redactAssistantPrivatePaths(text: string) {
  return text.replace(privatePathPattern, '〔内部路径已隐藏〕').replace(historicalPathPattern, '〔内部路径已隐藏〕');
}
