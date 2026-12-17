import { nav } from './api/http';
import { positiveId } from '../shared/json';

export async function libraryScope(): Promise<string> {
  if (!(await chrome.storage.local.get('margin:split-library'))['margin:split-library']) return '';
  const me = await nav();
  if (!me?.isLogin || !positiveId(me.mid)) throw new Error('登录后才可使用独立资料库');
  return ':' + me.mid;
}
