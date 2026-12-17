export const CHART_PALETTE = [
  '#C84F68', '#16817A', '#A66A1E', '#2E6DB4', '#7A59B2',
  '#277D56', '#B34E86', '#647782', '#8A653F', '#4967A8',
  '#6C7F2D', '#91557E', '#995A3D', '#347B90',
];

export const SERIES_COLORS = {
  teal: '#16817A',
  blue: '#2E6DB4',
  ochre: '#A66A1E',
  rose: '#C84F68',
  green: '#277D56',
  violet: '#7A59B2',
};

export function chartColor(index = 0) {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}
