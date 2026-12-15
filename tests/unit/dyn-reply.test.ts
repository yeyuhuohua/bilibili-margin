import { describe, expect, it } from 'vitest';
import { toReply } from '../../src/content/api/dyn';

describe('评论提及', () => {
  it('保留回复前缀、多次提及、长 UID 和表情，优先精确匹配较长昵称', () => {
    const message = '回复 @小明同学 : @小明[开心]@小明同学，@未确认';
    const reply = toReply({ content: {
      message, members: [{ uname: '小明', mid: 42 }, { uname: '小明同学', mid: '90071992547409931' }],
      emote: { '[开心]': { url: '//i0.hdslb.com/happy.gif' } },
    } });
    expect(reply.richText?.map(n => n.text).join('')).toBe(message);
    expect(reply.richText?.filter(n => n.mentionMid).map(n => [n.text, n.mentionMid])).toEqual([
      ['@小明同学', '90071992547409931'], ['@小明', 42], ['@小明同学', '90071992547409931'],
    ]);
    expect(reply.richText?.find(n => n.emoji)?.text).toBe('[开心]');
  });
  it('不链接邮箱、名字前缀或无效 UID，支持提交时的名称映射', () => {
    const message = 'test@example.com @小明同学 @无效 @未知 @小明';
    const reply = toReply({ content: { message, members: [null, { uname: '无效', mid: -1 }],
      at_name_to_mid: JSON.stringify({ example: 32, 小明: 42 }) } });
    expect(reply.richText).toEqual([{ text: 'test@example.com @小明同学 @无效 @未知 ' }, { text: '@小明', mentionMid: 42 }]);
    expect(toReply({ content: { message, at_name_to_mid: 'invalid' } }).richText).toEqual([{ text: message }]);
  });
});

describe('动态评论图片', () => {
  it('保留图片顺序、完整地址和 GIF，并统一为 HTTPS', () => {
    const reply = toReply({ content: { message: '带图评论', pictures: [
      { img_src: '//i0.hdslb.com/comment.jpg' },
      { img_src: 'http://i0.hdslb.com/comment.gif' },
      { img_src: 'https://i0.hdslb.com/comment.png?original=1' },
    ] } });
    expect(reply.pics).toEqual([
      'https://i0.hdslb.com/comment.jpg', 'https://i0.hdslb.com/comment.gif',
      'https://i0.hdslb.com/comment.png?original=1',
    ]);
    expect(reply.text).toBe('带图评论');
  });

  it('纯文字评论、异常图片列表和无效图片地址不生成图片', () => {
    expect(toReply({ content: { message: '纯文字' } }).pics).toEqual([]);
    expect(toReply({ content: { pictures: {} } }).pics).toEqual([]);
    expect(toReply({ content: { pictures: [null, {}, { img_src: '' }, { img_src: 'javascript:alert(1)' }] } }).pics).toEqual([]);
  });
});

describe('动态评论用户资料', () => {
  it('读取等级、动态头像框、粉丝勋章和铭牌', () => {
    const reply = toReply({
      rpid: 42, mid: 8,
      member: {
        uname: '评论用户', avatar: '//i0.hdslb.com/face.jpg',
        level_info: { current_level: 6 }, is_senior_member: 1,
        pendant: { image: 'frame.png', image_enhance: 'animated.webp', image_enhance_frame: '//i0.hdslb.com/frame.png' },
        fans_detail: {
          medal_name: '映间', level: 18,
          medal_color: 0xfff8ebf0, medal_color_end: 0xfff6eddf, medal_color_border: 0xffefe3c7,
          medal_color_name: 0xffab6890, medal_color_level: 0xffd9a0b6,
          first_icon: '//i0.hdslb.com/first.png', second_icon: '//i0.hdslb.com/second.png',
        },
        nameplate: { name: '有爱大佬', image_small: '//i0.hdslb.com/plate.png' },
      },
      content: { message: '前排' },
    });
    expect(reply.level).toBe(6);
    expect(reply.senior).toBe(true);
    expect(reply.pendant).toBe('animated.webp');
    expect(reply.medal).toEqual({
      name: '映间', level: 18, color: '#f8ebf0ff', endColor: '#f6eddfff', borderColor: '#efe3c7ff',
      nameColor: '#ab6890ff', levelColor: '#d9a0b6ff',
      firstIcon: 'https://i0.hdslb.com/first.png', secondIcon: 'https://i0.hdslb.com/second.png',
    });
    expect(reply.nameplate).toEqual({ name: '有爱大佬', image: 'https://i0.hdslb.com/plate.png' });
  });

  it('没有装扮时不生成多余标记，非法等级不会溢出', () => {
    const reply = toReply({ rpid: 1, mid: 1, member: { uname: '普通用户', level_info: { current_level: 9 }, pendant: {}, fans_detail: null, nameplate: {} } });
    expect(reply.level).toBe(6);
    expect(reply.pendant).toBeUndefined();
    expect(reply.medal).toBeUndefined();
    expect(reply.nameplate).toBeUndefined();
    expect(toReply({ rpid: 2 }).level).toBe(0);
  });

  it('兼容旧版粉丝勋章颜色并过滤非法样式', () => {
    expect(toReply({ member: { fans_detail: { medal_name: '粉丝', medal_color: 15761546 } } }).medal?.color).toBe('#f0808a');
    expect(toReply({ member: { fans_detail: { medal_name: '粉丝', medal_color: '#52BF25' } } }).medal?.color).toBe('#52BF25');
    expect(toReply({ member: { fans_detail: { medal_name: '粉丝', medal_color: 'red; display:none' } } }).medal?.color).toBe('');
  });

  it('解析评论区粉丝装扮卡片、专属编号、v2 结构与大会员昵称色', () => {
    const classic = toReply({
      rpid: 101, mid: 10,
      member: {
        uname: '装扮用户',
        vip: { vipStatus: 1, nickname_color: '#FB7299' },
        user_sailing: {
          pendant: { image: '//i0.hdslb.com/bfs/garb/pendant.png' },
          cardbg: {
            id: 1, name: '星海漫游', image: '//i0.hdslb.com/bfs/garb/item/card.png',
            jump_url: '//www.bilibili.com/h5/mall/equity-link/collect-home?item_id=1',
            fan: { is_fan: 1, number: 66, num_prefix: 'NO.', num_desc: '000066', color: '#4f8cff', name: '星海' },
          },
        },
      },
      content: { message: '好看' },
    });
    expect(classic.pendant).toBe('https://i0.hdslb.com/bfs/garb/pendant.png');
    expect(classic.vipColor).toBe('#FB7299');
    expect(classic.sailing).toEqual({
      name: '星海漫游',
      image: 'https://i0.hdslb.com/bfs/garb/item/card.png',
      jumpUrl: 'https://www.bilibili.com/h5/mall/equity-link/collect-home?item_id=1',
      isFan: true,
      fanPrefix: 'NO.',
      fanNumber: '000066',
      fanColor: '#4f8cff',
    });

    const v2 = toReply({
      rpid: 102, mid: 11,
      member: {
        uname: '收藏集用户',
        user_sailing_v2: {
          card_bg: {
            name: '典藏集', image: 'http://i0.hdslb.com/bfs/garb/open/v2.png',
            fan: { is_fan: true, num_desc: 'No.008059', color: 0xff6699 },
          },
        },
      },
      content: { message: '支持' },
    });
    expect(v2.sailing).toEqual({
      name: '典藏集',
      image: 'https://i0.hdslb.com/bfs/garb/open/v2.png',
      isFan: true,
      fanPrefix: 'No.',
      fanNumber: '008059',
      fanColor: '#ff6699',
    });

    const unsafe = toReply({
      rpid: 103, mid: 12,
      member: {
        uname: '异常数据',
        vip: { vipStatus: 0, nickname_color: '#FB7299' },
        user_sailing: {
          cardbg: { image: 'https://evil.example.com/x.png', jump_url: 'javascript:alert(1)', fan: { is_fan: 1, color: 'red;x:1' } },
        },
      },
      content: { message: '测试' },
    });
    expect(unsafe.sailing).toBeUndefined();
    expect(unsafe.vipColor).toBeUndefined();
  });
});
