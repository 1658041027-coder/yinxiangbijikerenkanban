declare module 'lunar-javascript' {
  export class Solar {
    static fromDate(date: Date): Solar;
    static fromYmd(y: number, m: number, d: number): Solar;
    getLunar(): Lunar;
  }
  export class Lunar {
    toString(): string;
    getDayInChinese(): string;
    getMonthInChinese(): string;
    getJieQi(): string;
    getFestivals(): string[];
  }
}
