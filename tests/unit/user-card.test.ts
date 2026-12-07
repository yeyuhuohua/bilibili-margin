import { describe, expect, it } from 'vitest';
import { parseUserCard, placeUserCard } from '../../src/content/ui/user-card-data';
import { USER_LEVEL_SVGS } from '../../src/content/ui/user-card-levels';

describe('parseUserCard', () => {
  it('解析完整的 UP 主名片字段（含性别、认证、大会员、获赞、头图与关注态）', () => {
    const info = parseUserCard({
      card: {
        mid: '43536',
        name: 'F1世界锦标赛',
        sex: '男',
        face: 'http://i0.hdslb.com/bfs/face/f1.jpg',
        sign: '旧签名',
        attention: 16,
        fans: 910000,
        level_info: { current_level: 6 },
        is_senior_member: 0,
        vip: { status: 1, type: 2, label: { text: '年度大会员' } },
        Official: { role: 3, title: 'F1世界一级方程式锦标赛官方账号', desc: '官方认证简介', type: 1 },
      },
      following: true,
      follower: 910200,
      like_num: 15895000,
      space: { s_img: 'http://i0.hdslb.com/bfs/space/s.jpg', l_img: 'bfs/space/l.jpg' },
    }, '0');

    expect(info).toEqual({
      mid: '43536',
      name: 'F1世界锦标赛',
      face: 'https://i0.hdslb.com/bfs/face/f1.jpg',
      sex: 'male',
      banner: 'https://i0.hdslb.com/bfs/space/l.jpg',
      sign: '官方认证简介',
      level: 6,
      senior: false,
      vip: '年度大会员',
      following: 16,
      follower: 910200,
      likes: 15895000,
      officialType: 1,
      officialTitle: 'F1世界一级方程式锦标赛官方账号',
      isFollowing: true,
    });
  });

  it('区分女性、保密性别、个人认证、硬核会员与缺省字段安全降级', () => {
    const female = parseUserCard({
      card: {
        name: '个人创作者',
        sex: '女',
        sign: '每周更新',
        friend: 24,
        fans: 3200,
        level_info: { current_level: 6 },
        is_senior_member: 1,
        vip: { status: 0, type: 2, label: { text: '' } },
        Official: { role: 1, title: '知名科技UP主', desc: '', type: 0 },
      },
      following: false,
    }, '9876543210987654321');

    expect(female).toMatchObject({
      mid: '9876543210987654321',
      name: '个人创作者',
      sex: 'female',
      banner: '',
      sign: '每周更新',
      level: 6,
      senior: true,
      vip: '',
      following: 24,
      follower: 3200,
      likes: null,
      officialType: 0,
      officialTitle: '知名科技UP主',
      isFollowing: false,
    });

    const secret = parseUserCard({
      card: { mid: '123', name: '保密用户', sex: '保密', level_info: { current_level: 0 } },
    }, '123');
    expect(secret?.sex).toBe('');
    expect(secret?.level).toBe(0);
    expect(parseUserCard(null, '123')).toBeNull();
    expect(parseUserCard({ card: { name: '无ID' } }, '0')).toBeNull();
  });
});

describe('USER_LEVEL_SVGS', () => {
  it('包含 Lv0–Lv6 与硬核会员全部 8 套官方视频页向量图标', () => {
    for (const key of ['0', '1', '2', '3', '4', '5', '6', 'h'] as const) {
      expect(USER_LEVEL_SVGS[key]).toContain('<svg ');
      expect(USER_LEVEL_SVGS[key]).toContain('<path ');
    }
    expect(USER_LEVEL_SVGS['6']).toContain('#FF0000');
    expect(USER_LEVEL_SVGS['h']).toContain('0 0 2633 1024');
  });
});

describe('placeUserCard', () => {
  it('默认置于触发器下方并按视口边界收敛', () => {
    const pos = placeUserCard({ left: 100, right: 140, top: 120, bottom: 160 }, 366, 260, 1440, 900);
    expect(pos).toEqual({ left: 100, top: 170, origin: 'left top' });
  });

  it('底部空间不足时自动翻转到触发器上方，右侧超界时贴右边缘收敛', () => {
    const pos = placeUserCard({ left: 1200, right: 1240, top: 760, bottom: 800 }, 366, 280, 1440, 900);
    expect(pos).toEqual({ left: 1062, top: 470, origin: 'right bottom' });
  });

  it('左侧栏触发器优先向右展开', () => {
    const pos = placeUserCard({ left: 40, right: 76, top: 240, bottom: 276 }, 366, 260, 1440, 900, true);
    expect(pos).toEqual({ left: 86, top: 228, origin: 'left top' });
  });
});
