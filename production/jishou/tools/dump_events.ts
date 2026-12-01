// 给 Python 用：把时间轴的基础事件表（按 video/src/bus/version.json 选 A、B 两版）打印成 JSON
import { EVENTS_BASE } from '../video/src/bus/timeline';
console.log(JSON.stringify(EVENTS_BASE));
