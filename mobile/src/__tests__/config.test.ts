import { parseSiteUrl } from '../config';

describe('parseSiteUrl', () => {
  it('acepta un origen https y quita la barra final', () => {
    expect(parseSiteUrl('https://ticket.example/')).toBe('https://ticket.example');
  });
  it('acepta http solo en un servidor local de desarrollo', () => {
    expect(parseSiteUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(parseSiteUrl('http://10.0.2.2:3000')).toBe('http://10.0.2.2:3000');
    expect(() => parseSiteUrl('http://ticket.example')).toThrow('https');
  });
  it('rechaza rutas, credenciales y valores vacíos', () => {
    expect(() => parseSiteUrl('https://ticket.example/w/abc')).toThrow('origen');
    expect(() => parseSiteUrl('https://user:pass@ticket.example')).toThrow('origen');
    expect(() => parseSiteUrl('')).toThrow('Falta');
    expect(() => parseSiteUrl('no es una url')).toThrow('válida');
  });
});
