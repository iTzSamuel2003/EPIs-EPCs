do $function$
declare
  v_mappings jsonb := $contract_map$
[
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Balaclava",
    "target_code": "A04-063",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Bota de borracha",
    "target_code": "A04-056",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Calçado de segurança",
    "target_code": "A04-055",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Capa de chuva",
    "target_code": "A04-057",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Capacete aba total",
    "target_code": "A04-066",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Conjunto anti-chamas",
    "target_code": "A04-061",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Óculos de proteção",
    "target_code": "A04-051",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Óculos incolor",
    "target_code": "A04-052",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Perneira",
    "target_code": "A04-065",
    "required_annex": "04"
  },
  {
    "function_name": "Ajudante de poda",
    "legacy_name": "Protetor solar",
    "target_code": "A04-062",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Balaclava",
    "target_code": "A04-063",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Bota de borracha",
    "target_code": "A04-056",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Calçado de segurança",
    "target_code": "A04-055",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Capa de chuva",
    "target_code": "A04-057",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Capacete aba total",
    "target_code": "A04-066",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Cinto tipo paraquedista",
    "target_code": "A04-058",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Conjunto anti-chamas",
    "target_code": "A04-061",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Óculos de proteção",
    "target_code": "A04-051",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Perneira",
    "target_code": "A04-065",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Protetor solar",
    "target_code": "A04-062",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Talabarte",
    "target_code": "A04-059",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Balde de içamento",
    "target_code": "A04-080",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Carretilha",
    "target_code": "A04-078",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Chave 13 combinada",
    "target_code": "A04-101",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Morta",
    "legacy_name": "Mosquetão",
    "target_code": "A04-067",
    "required_annex": "04"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Alicate bomba d'água",
    "target_code": "A05-072",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Balaclava",
    "target_code": "A04-063",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Bolsa para capacete",
    "target_code": "A04-023",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Calçado de segurança",
    "target_code": "A04-055",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Capacete aba total",
    "target_code": "A04-066",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Cinto linha viva",
    "target_code": "A04-058",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Conjunto anti-chamas",
    "target_code": "A04-061",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Óculos cinza",
    "target_code": "A04-051",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Óculos incolor",
    "target_code": "A04-052",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Perneira",
    "target_code": "A04-065",
    "required_annex": "05"
  },
  {
    "function_name": "Eletricista de Linha Viva",
    "legacy_name": "Protetor solar",
    "target_code": "A04-062",
    "required_annex": "05"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Balaclava",
    "target_code": "A04-063",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Bota de borracha",
    "target_code": "A04-056",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Calçado de segurança",
    "target_code": "A04-055",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Capa de chuva",
    "target_code": "A04-057",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Capacete aba total",
    "target_code": "A04-066",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Conjunto anti-chamas",
    "target_code": "A04-061",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Perneira",
    "target_code": "A04-065",
    "required_annex": "04"
  },
  {
    "function_name": "Encarregado LM",
    "legacy_name": "Protetor solar",
    "target_code": "A04-062",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Balaclava",
    "target_code": "A04-063",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Bota de borracha",
    "target_code": "A04-056",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Calçado de segurança",
    "target_code": "A04-055",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Capa de chuva",
    "target_code": "A04-057",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Capacete aba total",
    "target_code": "A04-066",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Conjunto anti-chamas",
    "target_code": "A04-061",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Óculos de proteção",
    "target_code": "A04-051",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Óculos incolor",
    "target_code": "A04-052",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Perneira",
    "target_code": "A04-065",
    "required_annex": "04"
  },
  {
    "function_name": "Motorista operador de Munck",
    "legacy_name": "Protetor solar",
    "target_code": "A04-062",
    "required_annex": "04"
  }
]
$contract_map$::jsonb;
begin
  if exists (
    select 1
    from jsonb_to_recordset(v_mappings) as mapping(
      function_name text,
      legacy_name text,
      target_code text,
      required_annex text
    )
    cross join public.organizations as organization
    left join public.function_templates as template
      on template.organization_id = organization.id
      and template.name = mapping.function_name
      and exists (
        select 1
        from public.contract_scenarios as scenario
        where scenario.organization_id = template.organization_id
          and scenario.id = template.contract_scenario_id
          and lpad(substring(scenario.source_annex from '([0-9]{1,2})'), 2, '0') = mapping.required_annex
      )
    left join public.function_template_items as source_item
      on source_item.organization_id = organization.id
      and source_item.template_id = template.id
      and source_item.material_name = mapping.legacy_name
      and source_item.material_id is null
    left join lateral (
      select material.id, material.name, material.type
      from public.materials as material
      where material.organization_id = organization.id
        and material.contract_item_code = mapping.target_code
        and material.status = 'active'
        and material.merged_into_material_id is null
        and exists (
          select 1
          from public.material_contract_annexes as association
          join public.organization_annex_settings as setting
            on setting.organization_id = association.organization_id
            and lpad(trim(setting.annex_number), 2, '0') = lpad(trim(association.annex_number), 2, '0')
            and setting.active
          where association.organization_id = material.organization_id
            and association.material_id = material.id
            and lpad(trim(association.annex_number), 2, '0') = mapping.required_annex
        )
    ) as target on true
    group by organization.id, mapping.function_name, mapping.legacy_name, mapping.target_code
    having count(distinct source_item.id) <> 1
      or count(distinct target.id) <> 1
  ) then
    raise exception 'Vinculos contratuais de listas por funcao nao passaram na validacao previa.';
  end if;

  insert into private.contract_template_install_context (
    backend_pid, transaction_id, organization_id
  )
  select pg_catalog.pg_backend_pid(), pg_catalog.txid_current(), organization.id
  from public.organizations as organization
  where exists (
    select 1
    from public.function_templates as template
    join public.function_template_items as source_item
      on source_item.organization_id = template.organization_id
      and source_item.template_id = template.id
      and source_item.material_id is null
    join jsonb_to_recordset(v_mappings) as mapping(
      function_name text,
      legacy_name text,
      target_code text,
      required_annex text
    ) on mapping.function_name = template.name
      and mapping.legacy_name = source_item.material_name
    where template.organization_id = organization.id
  );

  with mapping as (
    select *
    from jsonb_to_recordset(v_mappings) as entry(
      function_name text,
      legacy_name text,
      target_code text,
      required_annex text
    )
  )
  update public.function_template_items as item
  set material_id = target.id,
      material_name = target.name,
      item_type = target.type::text
  from mapping
  join public.function_templates as template
    on template.name = mapping.function_name
  join public.contract_scenarios as scenario
    on scenario.organization_id = template.organization_id
    and scenario.id = template.contract_scenario_id
    and lpad(substring(scenario.source_annex from '([0-9]{1,2})'), 2, '0') = mapping.required_annex
  join public.organizations as organization
    on organization.id = template.organization_id
  join public.function_template_items as source_item
    on source_item.organization_id = template.organization_id
    and source_item.template_id = template.id
    and source_item.material_name = mapping.legacy_name
    and source_item.material_id is null
  join public.materials as target
    on target.organization_id = template.organization_id
    and target.contract_item_code = mapping.target_code
    and target.status = 'active'
    and target.merged_into_material_id is null
    and exists (
      select 1
      from public.material_contract_annexes as association
      join public.organization_annex_settings as setting
        on setting.organization_id = association.organization_id
        and lpad(trim(setting.annex_number), 2, '0') = lpad(trim(association.annex_number), 2, '0')
        and setting.active
      where association.organization_id = target.organization_id
        and association.material_id = target.id
        and lpad(trim(association.annex_number), 2, '0') = mapping.required_annex
    )
  where item.id = source_item.id;

  delete from private.contract_template_install_context as install_context
  where install_context.backend_pid = pg_catalog.pg_backend_pid()
    and install_context.transaction_id = pg_catalog.txid_current();
end;
$function$;