import type { APIRoute } from 'astro';
import { business as b } from '../business';

export const GET = (() =>
  new Response(
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Hodžić;Moreno;;;',
      `FN:${b.name}`,
      `ORG:${b.legalName}`,
      `TEL;TYPE=CELL:${b.phone}`,
      `EMAIL:${b.email}`,
      `ADR;TYPE=WORK:;;${b.street};${b.city};;${b.postcode};Slovenija`,
      'END:VCARD',
      '',
    ].join('\r\n'),
    { headers: { 'Content-Type': 'text/vcard; charset=utf-8' } },
  )) satisfies APIRoute;
