export const NOVADESK_ENDPOINT_ID = 'novadesk';
export const NOVADESK_ENDPOINT_NAME = 'NovaDesk';

export function mapModelItem(model) {
  const name = typeof model?.id === 'string' ? model.id.trim() : '';
  if (!name) return null;
  const item = { name };
  const label = typeof model?.name === 'string' ? model.name.trim() : '';
  if (label && label !== name) item.label = label;
  return item;
}

export function buildSelectionPayload({ gateway, model, models }) {
  const url = String(gateway?.v1 ?? '').trim().replace(/\/+$/, '');
  const key = String(gateway?.key ?? '').trim();
  const seen = new Set();
  const list = [];

  for (const modelItem of models ?? []) {
    const item = mapModelItem(modelItem);
    if (!item || seen.has(item.name)) continue;
    seen.add(item.name);
    list.push(item);
  }

  const active = typeof model?.id === 'string' ? model.id.trim() : '';
  if (active && !seen.has(active)) {
    const item = mapModelItem(model);
    if (item) list.unshift(item);
  }

  return {
    'gateway.url': url,
    'gateway.key': key,
    model: active || list[0]?.name || '',
    models: list
  };
}

export const agent = {
  id: 'bruno',
  name: 'Bruno',
  icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAE60lEQVR4Aa3BC0zUdQAH8O///+e44/54xymSB5wKCCeYTj0Bm2ilDUQntlYzaQLRMsiFLVlNN2xAgIYZZaDiWTR0gTXwVaKpDFLjlcZ1Io7XIcjjuIPjTh73/HW3uI2RGFafD4UZIoTAaDTSXC6XUBRFMEMUnqCvr49JTU3d0t3dvaNL1RpuGx+aC8bVKJy74J5UKr0YFRUlT0xM7MUTUHiMiooKYUlJyRu1NbfeDPd5JItfL8bKAAEYmoJDv86E83UDOHFVPSJd8UK2TCYrSUlJ6RAIBJiKwhS5ublrTuR/dmZbOF8cEzYXwRIW0zFZbDh8thNVd4fQZ5xT+/r22MTMzMx7mITCJHl5eWEnv8y8diZVyko8eXgat9v0ePuYajAhac+6vXv3NmECjQlVVVWC40cOlXz3QRAr8eThaa0MEOD07oDZRfJjpQqFgosJDOwIIYiLizuQHGHdGBEiwr/lKXCFefyR19Efag3t7e23YEfDrry8fL5p4G7ytrXz8F/t3OiLfpVyT319PQ92DOw6Ozv3736JFyH1ZeGQdaYdESEesFiBzRl3IPXhw2cOD1Ml5ClhI4B+1IKfGwexwn8WGJqC3jDKFl28c7+trU1BKxQK3qhWFb9plSccjGYbrisGQVMUAAI3Vxo0ReFxWB4DEIJAbz7O1agpABTstj8/D22tLTsIIXBJS0vbFL2MN5uhKTh0acbhP48PB44LjfJ9yzGd/KRgOOnHLJhAiUVc4sPXv1BYWCiglUpl6LolIjiNjFvBchlMRQhgtRFYbQSE4G8oUAR/IbAL8XXjFBQUSFxYlh0ZM1nhxOcyGDFaMZnZShCeWocenQ0Ogc9wUJ2zChSFSQjsCCZo9CYik8kGaT8/v7qb93RwEotc0TtoxGTVyiHozCwCgxZjUaAUnToX/Nqsg9PwqAUCvguczFYCxUO0pKen99JZWVmVl5WmHqPZBgd3NxfoRixwaGjVQ2swI0DshjX+gAelBd+qQfRSVyz2ZdE7ZERjhwFNDx5B6sPC6VyNGnyR9ymJRAKmoKDAtnRFGIY13ZFhQUI4lNWosVHmiaJrPfDgc7Bs4Sy88pwXBFwrXlzijpQt8+HGZXCzSYdbzcMgBOC40AgLEsJiJXj3hEp/8POjccXFxaM07HJycgqOX9e3dGvHoTWYoeofg8idg9VSIUpu9MHp/sNRtPaOwqn0Rj9WS4VY7ueO0l/64JB3vhPeQWE5kZGRGtgxsJPL5ZZd773fePTU5bjWnhG6ScPvkAitoi2hXjhbo8aPDRo0dY3gwlUtbjcboLdYcLyiG6JZHLwT5Yvs7zvQPCRs6x/Qzi5rZOpOfl20Mz8/3wY7BhOqq6sflF26ofqjy9SRlZX11r7Dpa9ueNbdI2GDD45VdMNbw+LT0BC8tsAbJXV9EC/kIDchCBW/aVDc4HoxOyfn5a9OX1cnJe9Ki4mJ0WEChWlkZGSEfFN45NJHMZ6SK3e0SPMKhg/Lg0OZqhcG6RhMFoLiGtvv+9M/2RAbGzuEx2AwjcrKyoHsA4e+NVtsYwb9kL94nBH6sm5wuNqjgc8ycdsDhBza/eHHSVu3btVjGhRmIDo6erNXi/LCwdBgUBSFmGv1luSDh30TEhLU+Ac0ZkAul//Uv2jJF6uuNGjCLtUOS9auz4iPj1fj/0YIASEET+NP1mwPUDa9r0oAAAAASUVORK5CYII=',
  dir: '~/.config/novadesk/bruno-home',
  config: '~/.config/novadesk/bruno-agent.json',
  format: 'json',
  model: 'model',
  ua: ['Bruno/'],
  notice:
    'Restart Bruno after selecting a model. Disconnecting restores your previous AI endpoint and model. 选模型后重启 Bruno，断开连接会还原原有 AI 配置。'
};

export function connect(input) {
  return buildSelectionPayload(input);
}

