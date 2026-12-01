import type {BusLayout} from '../../production/jishou/video/src/bus/BusDraft';

// 正片的全网布局在导出时确定。节选只携带两个出镜版本所需的终点牌和默认字位。
export const northExtensionLayout: BusLayout = {
  "minimapCenter": {
    "x": 695.7,
    "y": 3719.2
  },
  "minimapBounds": [
    -8322.999869837411,
    9131.900432801285,
    -6035.66572932234,
    6594.093268286175
  ],
  "badgeSlots": [
    {
      "keys": [
        "北延-1路/0"
      ],
      "slot": {
        "sid": "S0132",
        "anchor": [
          3060.3,
          6274.7
        ],
        "usesHistory": true,
        "offset": [
          -52,
          35
        ],
        "width": 29,
        "worldBox": [
          2841.1000000000004,
          6111.5,
          2946.7000000000003,
          6213.9
        ]
      }
    },
    {
      "keys": [
        "1975-1路/0"
      ],
      "slot": {
        "sid": "S0110",
        "anchor": [
          3314.2,
          4721.8
        ],
        "usesHistory": true,
        "offset": [
          -36.5,
          0
        ],
        "width": 29,
        "worldBox": [
          3144.6,
          4670.6,
          3250.2,
          4773
        ]
      }
    },
    {
      "keys": [
        "1975-1路/1133",
        "北延-1路/1404"
      ],
      "slot": {
        "sid": "S0151",
        "anchor": [
          -203.1,
          -910.3
        ],
        "usesHistory": true,
        "offset": [
          0,
          -35
        ],
        "width": 29,
        "worldBox": [
          -255.9,
          -849.5,
          -150.29999999999998,
          -747.0999999999999
        ]
      }
    }
  ],
  "labelOffsets": {
    "S0151": {
      "x": 23,
      "y": 18,
      "anchor": "start",
      "size": 19
    },
    "S0109": {
      "x": -14,
      "y": -18,
      "anchor": "end",
      "size": 19
    },
    "S0108": {
      "x": -14,
      "y": -18,
      "anchor": "end",
      "size": 19
    },
    "S0110": {
      "x": -51,
      "y": 0,
      "anchor": "end",
      "size": 19
    },
    "S0294": {
      "x": -14,
      "y": -18,
      "anchor": "end",
      "size": 19
    },
    "S0298": {
      "x": -23,
      "y": 0,
      "anchor": "end",
      "size": 19
    },
    "S0313": {
      "x": 14,
      "y": 18,
      "anchor": "start",
      "size": 19
    },
    "S0111": {
      "x": -14,
      "y": 0,
      "anchor": "end",
      "size": 19
    },
    "S0133": {
      "x": 36,
      "y": -43,
      "anchor": "middle",
      "size": 16
    },
    "S0292": {
      "x": -23,
      "y": -18,
      "anchor": "end",
      "size": 19
    },
    "S0295": {
      "x": 35,
      "y": 0,
      "anchor": "start",
      "size": 19
    },
    "S0300": {
      "x": -14,
      "y": -18,
      "anchor": "end",
      "size": 19
    },
    "S0106": {
      "x": 14,
      "y": 36,
      "anchor": "start",
      "size": 19
    },
    "S0112": {
      "x": -64,
      "y": -134,
      "anchor": "middle",
      "size": 16
    },
    "S0132": {
      "x": -126,
      "y": 0,
      "anchor": "end",
      "size": 19
    },
    "S0170": {
      "x": -23,
      "y": -64,
      "anchor": "end",
      "size": 16
    },
    "S0314": {
      "x": 14,
      "y": 18,
      "anchor": "start",
      "size": 19
    },
    "S0315": {
      "x": 23,
      "y": 18,
      "anchor": "start",
      "size": 19
    },
    "S0296": {
      "x": -14,
      "y": 0,
      "anchor": "end",
      "size": 19
    }
  }
};
