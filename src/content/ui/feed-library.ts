import { h, icon, ICONS } from '../dom';
import { followTags } from '../api/space';
import type { Dyn } from '../api/dyn';
import { getJSON } from '../api/http';
import { askText, libraryDialog } from './library-dialog';
import { toast, toggle } from './controls';

interface Saved { id: string; author: string; text: string; label: string }
type Store = { read: string[]; stars: Record<string,string>; saved: Saved[]; dim: boolean };

export class FeedLibrary {
  private key = '';
  private data: Store = { read: [], stars: {}, saved: [], dim: false };
  private group?: Set<string>;
  private alerted = new Set<string>();
  private authors = new Set<string>();
  private alertTimer=0;
  notify(app: HTMLElement, d: Dyn, settings: {quietStart:string;quietEnd:string}) {
    if (this.alerted.has(d.id) || this.read.has(d.id)) return;
    const {quietStart:start,quietEnd:end} = settings;
    const now = new Date().toTimeString().slice(0,5);
    if (start && end && start!==end && (start<end ? now>=start && now<end : now>=start || now<end)) return;
    this.alerted.add(d.id);
    this.authors.add(d.author);
    clearTimeout(this.alertTimer);
    this.alertTimer=window.setTimeout(()=>{
      if(app.isConnected) toast(app,'特别关注更新：'+[...this.authors].slice(0,3).join('、'));
      this.authors.clear();
    },250);
  }
  private tag = '';
  private groupName = '';
  private period = '';
  private mode = '';
  private read = new Set<string>();
  readonly button = h('button', { class:'fd-extra', type:'button', title:'关注分组、阅读筛选与稍后读', 'aria-label':'动态阅读管理', onclick: () => this.open() },icon(ICONS.book));
  constructor(private update: () => void) {}

  async init(mid: string) {
    if (!mid || mid === '0') return;
    this.key = 'margin:feed-library:' + mid;
    const data = (await chrome.storage.local.get(this.key))[this.key] as Store | undefined;
    if (data?.stars && Array.isArray(data.read) && Array.isArray(data.saved)) this.data = data;
    this.read = new Set(this.data.read);
  }
  private save() {
    if (this.key) void chrome.storage.local.set({ [this.key]:this.data }).catch(() => toast(this.button, '阅读记录保存失败'));
  }
  mark(id: string) {
    if (!id || this.read.has(id)) return;
    this.read.add(id);
    if (this.read.size > 1500) this.read.delete(this.read.values().next().value!);
    this.data.read = [...this.read]; this.save();
  }
  get active() { return !!(this.group || this.period || this.mode); }
  reset() { this.tag = this.groupName = this.period = this.mode = ''; this.group = undefined; this.button.removeAttribute('data-active'); }
  summary(): string[] {
    const out: string[] = [];
    if (this.group) out.push(this.groupName || '关注分组');
    if (this.period) out.push(this.period === 'today' ? '今天' : this.period === 'yesterday' ? '昨天' : '最近七天');
    if (this.mode) out.push(this.mode === 'star' ? '特别关注' : this.mode === 'unread' ? '仅未读' : '已保存');
    return out;
  }
  accepts(d: Dyn) {
    if (this.group && !this.group.has(String(d.mid))) return false;
    if (this.mode === 'star' && !this.star(d)) return false;
    if (this.mode === 'unread' && this.read.has(d.id)) return false;
    if (this.mode === 'saved' && !this.data.saved.some(s => s.id === d.id)) return false;
    if (!this.period) return true;
    const start = new Date(); start.setHours(0,0,0,0);
    const elapsed = start.getTime() - d.ts * 1000;
    return this.period === 'today' ? elapsed <= 0 : this.period === 'yesterday' ? elapsed > 0 && elapsed <= 86400000 : elapsed <= 6 * 86400000;
  }
  star(d: Pick<Dyn,'mid'>) { return !!this.data.stars[String(d.mid)]; }
  sync(card: HTMLElement, d: Dyn) {
    card.classList.toggle('fd-starred',this.star(d));
    card.classList.toggle('fd-seen', this.data.dim && this.read.has(d.id));
    card.querySelector('.fd-star')?.setAttribute('aria-pressed',String(this.star(d)));
    card.querySelector('.fd-save')?.setAttribute('aria-pressed',String(this.data.saved.some(s => s.id === d.id)));
  }
  attach(card: HTMLElement, d: Dyn) {
    const bar = card.querySelector('.dy-acts');
    if (!bar || !d.id) return;
    const action = (cls:string, title:string, glyph:string, click:()=>void) => h('button', {
      type:'button', class:'fd-extra '+cls, title, 'aria-label':title, onclick:click,
    },icon(glyph));
    if (Number(d.mid)) bar.append(action('fd-star','特别关注（本机）',ICONS.star,() => {
      if (this.star(d)) delete this.data.stars[String(d.mid)];
      else this.data.stars[String(d.mid)] = d.author;
      this.save(); this.update();
    }));
    bar.append(action('fd-save','稍后读',ICONS.book,async () => {
      const items = this.data.saved;
      if (items.some(s=>s.id===d.id)) this.data.saved = items.filter(s=>s.id!==d.id);
      else {
        const label = await askText(card, '稍后读分类', { action: '保存', initial: '默认', maxLength: 30 });
        if (label === null) return;
        items.unshift({ id:d.id, author:d.author, label:label.trim().slice(0,30)||'默认', text:(d.title || d.text || d.video?.title || '动态').slice(0,200) });
      }
      this.save(); this.update();
    }));
    this.sync(card,d);
  }
  private open() {
    const {dialog,tools,body,status} = libraryDialog(this.button,'动态阅读管理');
    const select = (name:string, values:string[][], value:string) => {
      const s = h('select',{'aria-label':name}, ...values.map(([id,text])=>h('option',{value:id},text)));
      s.value = value; return s;
    };
    const mode = select('阅读状态',[['','全部动态'],['star','特别关注'],['unread','仅未读'],['saved','已保存']],this.mode);
    const period = select('发布时间',[['','不限日期'],['today','今天'],['yesterday','昨天'],['week','最近七天']],this.period);
    const group = select('关注分组',[['','全部分组']], '');
    if (CSS.supports('appearance', 'base-select')) {
      group.prepend(h('button', { type: 'button' }, document.createElement('selectedcontent')));
    }
    group.disabled = true;
    const showGroupName = () => { group.title = group.selectedOptions[0]?.text ?? ''; };
    group.addEventListener('change', showGroupName);
    void followTags().then(tags => {
      for (const t of tags) group.add(new Option(t.name,t.id));
      group.value = this.tag; group.disabled = false;
      showGroupName();
    }).catch(()=>{ status.textContent='关注分组读取失败'; });
    let dim = this.data.dim;
    const dimToggle = toggle(dim, '淡化已读', value => { dim = value; });
    const apply = h('button',{type:'button',onclick:async()=>{
      apply.disabled = true;
      try {
        let ids: Set<string> | undefined;
        if (group.disabled) ids = this.group;
        else if (group.value) {
          ids = new Set();
          for (let pn=1; dialog.open; pn++) {
            const data = await getJSON<{mid:number|string}[] | null>('/x/relation/tag',{tagid:group.value,pn,ps:50});
            const before = ids.size;
            for (const u of data ?? []) ids.add(String(u.mid));
            if (!data || data.length < 50 || ids.size === before) break;
          }
        }
        if (!dialog.open) return;
        this.group = ids; if (!group.disabled) { this.tag = group.value; this.groupName = group.value ? (group.selectedOptions[0]?.text ?? '') : ''; }
        this.period = period.value; this.mode = mode.value; this.data.dim = dim;
        this.button.toggleAttribute('data-active',this.active);
        this.save(); this.update(); dialog.close();
      } catch { status.textContent='分组读取失败，请重试'; } finally { apply.disabled = false; }
    }},'应用');
    tools.classList.add('fd-reading-tools');
    const picker = (control: HTMLSelectElement) => h('div', { class: 'tk-select' }, control, icon(ICONS.chevronDown));
    tools.append(picker(group), picker(period), picker(mode), h('label', {}, dimToggle, '淡化已读'), apply);
    const query = h('input',{type:'search',placeholder:'搜索稍后读、分类或作者','aria-label':'搜索稍后读'});
    const entries = h('div');
    function removeButton(run:()=>void) { return h('button',{type:'button',onclick:run},'移除'); }
    const paint = () => {
      entries.replaceChildren(...this.data.saved.filter(s=>[s.author,s.label,s.text].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())).map(s =>
        h('div',{class:'lib-row'},h('a',{href:'https://www.bilibili.com/opus/'+s.id,target:'_blank'},s.text,h('small',{},s.label+' · '+s.author)),
          removeButton(()=>{ this.data.saved = this.data.saved.filter(item=>item!==s); this.save(); paint(); this.update(); }))));
    };
    query.oninput = paint;
    body.append(h('strong',{},'特别关注'),...Object.entries(this.data.stars).map(([id,name])=>{
      const row = h('div',{class:'lib-row'},name,removeButton(()=>{delete this.data.stars[id];row.remove();this.save();this.update();})); return row;
    }),h('div',{class:'lib-tools'},h('strong',{},'稍后读'),query),entries); paint();
  }
}
