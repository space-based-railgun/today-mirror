// 天气共享模块：常用城市预设、WMO 天气代码中文映射、穿衣与出行建议（纯函数，主/渲染共用）

export interface CityPreset {
  name: string
  lat: number
  lon: number
}

/** 常用城市（离线兜底坐标；其它城市可在设置里按名称通过地理编码解析一次后保存） */
export const CITY_PRESETS: CityPreset[] = [
  { name: '北京', lat: 39.9042, lon: 116.4074 },
  { name: '上海', lat: 31.2304, lon: 121.4737 },
  { name: '广州', lat: 23.1291, lon: 113.2644 },
  { name: '深圳', lat: 22.5431, lon: 114.0579 },
  { name: '天津', lat: 39.3434, lon: 117.3616 },
  { name: '重庆', lat: 29.563, lon: 106.5516 },
  { name: '杭州', lat: 30.2741, lon: 120.1551 },
  { name: '南京', lat: 32.0603, lon: 118.7969 },
  { name: '成都', lat: 30.5728, lon: 104.0668 },
  { name: '武汉', lat: 30.5928, lon: 114.3055 },
  { name: '西安', lat: 34.3416, lon: 108.9398 },
  { name: '苏州', lat: 31.2989, lon: 120.5853 },
  { name: '郑州', lat: 34.7466, lon: 113.6254 },
  { name: '长沙', lat: 28.2282, lon: 112.9388 },
  { name: '沈阳', lat: 41.8057, lon: 123.4315 },
  { name: '青岛', lat: 36.0671, lon: 120.3826 },
  { name: '厦门', lat: 24.4798, lon: 118.0894 },
  { name: '昆明', lat: 25.0389, lon: 102.7183 },
  { name: '哈尔滨', lat: 45.8038, lon: 126.5349 },
  { name: '济南', lat: 36.6512, lon: 117.12 },
  { name: '合肥', lat: 31.8206, lon: 117.2272 },
  { name: '福州', lat: 26.0745, lon: 119.2965 },
  { name: '南昌', lat: 28.682, lon: 115.8579 },
  { name: '贵阳', lat: 26.647, lon: 106.6302 },
  { name: '南宁', lat: 22.817, lon: 108.3665 },
  { name: '太原', lat: 37.8706, lon: 112.5489 },
  { name: '石家庄', lat: 38.0428, lon: 114.5149 },
  { name: '长春', lat: 43.8171, lon: 125.3235 },
  { name: '兰州', lat: 36.0611, lon: 103.8343 },
  { name: '海口', lat: 20.044, lon: 110.1999 },
  { name: '银川', lat: 38.4872, lon: 106.2309 },
  { name: '西宁', lat: 36.6171, lon: 101.7782 },
  { name: '乌鲁木齐', lat: 43.8256, lon: 87.6168 },
  { name: '呼和浩特', lat: 40.8424, lon: 111.749 },
  { name: '拉萨', lat: 29.652, lon: 91.1721 },
  { name: '三亚', lat: 18.2528, lon: 109.5119 },
  { name: '宁波', lat: 29.8683, lon: 121.544 },
  { name: '无锡', lat: 31.4912, lon: 120.3119 },
  { name: '佛山', lat: 23.0219, lon: 113.1214 },
  { name: '东莞', lat: 23.0207, lon: 113.7518 },
  { name: '珠海', lat: 22.2707, lon: 113.5767 },
  { name: '温州', lat: 27.9938, lon: 120.6994 },
  { name: '大连', lat: 38.914, lon: 121.6147 },
  { name: '烟台', lat: 37.4638, lon: 121.4479 },
  { name: '桂林', lat: 25.2736, lon: 110.29 },
  { name: '洛阳', lat: 34.6197, lon: 112.454 },
  { name: '香港', lat: 22.3193, lon: 114.1694 },
  { name: '澳门', lat: 22.1987, lon: 113.5439 },
  { name: '台北', lat: 25.033, lon: 121.5654 }
]

/** 按名称查预设（去掉「市」后缀、忽略首尾空白） */
export function findCityPreset(name: string): CityPreset | undefined {
  const key = name.trim().replace(/市$/, '')
  if (!key) return undefined
  return CITY_PRESETS.find((c) => c.name === key)
}

/** WMO 天气代码 → 简短中文（Open-Meteo 使用） */
export function weatherText(code: number): string {
  const c = Math.round(Number(code))
  if (c === 0) return '晴'
  if (c === 1) return '晴间多云'
  if (c === 2) return '多云'
  if (c === 3) return '阴'
  if (c === 45 || c === 48) return '雾'
  if (c === 51 || c === 53 || c === 55) return '毛毛雨'
  if (c === 56 || c === 57) return '冻雨'
  if (c === 61) return '小雨'
  if (c === 63) return '中雨'
  if (c === 65) return '大雨'
  if (c === 66 || c === 67) return '冻雨'
  if (c === 71) return '小雪'
  if (c === 73) return '中雪'
  if (c === 75) return '大雪'
  if (c === 77) return '雪粒'
  if (c === 80 || c === 81 || c === 82) return '阵雨'
  if (c === 85 || c === 86) return '阵雪'
  if (c === 95) return '雷阵雨'
  if (c === 96 || c === 99) return '雷暴冰雹'
  return '未知'
}

export interface AdviceInput {
  current: { temp: number; code: number }
  today: { min: number; max: number; pop: number; code: number }
  tomorrow?: { min: number; max: number; code: number }
}

/** 由温度 / 温差 / 降水 / 降雪给出穿衣与出行建议（纯规则，不联网） */
export function buildAdvice(input: AdviceInput): string {
  const t = input.current.temp
  const parts: string[] = []
  const cloth =
    t <= -10
      ? '严寒，穿羽绒服，戴好帽子、围巾和手套'
      : t <= 0
        ? '寒冷，建议羽绒服或厚棉衣配高领毛衣'
        : t <= 8
          ? '偏冷，穿厚外套或大衣加毛衫'
          : t <= 15
            ? '微凉，夹克或风衣搭薄毛衣即可'
            : t <= 22
              ? '舒适，长袖或薄外套就够'
              : t <= 28
                ? '偏暖，穿短袖或薄衫'
                : '炎热，穿轻薄透气衣物，注意补水防暑'
  parts.push(`当前 ${Math.round(t)}℃，${cloth}`)
  if (input.today.max - input.today.min >= 8) parts.push('昼夜温差大，早晚记得添衣')
  if (input.today.pop >= 50) parts.push(`降水概率 ${Math.round(input.today.pop)}%，出门带伞`)
  const code = input.current.code
  const rain = (code >= 51 && code <= 67) || (code >= 80 && code <= 82)
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86
  if (rain) parts.push('有雨，路面湿滑注意安全')
  if (snow) parts.push('有雪，注意保暖防滑')
  if (input.tomorrow && input.tomorrow.max <= input.today.max - 5) parts.push('明天明显降温，提前准备厚衣物')
  return parts.join('；')
}
