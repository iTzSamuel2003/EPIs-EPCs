do $function$
declare
  v_item_count integer;
  v_organization_count integer;
  v_deleted_count integer;
begin
  create temporary table pg_temp.function_template_items_to_remove
  on commit drop
  as
  with approved_missing(function_name, legacy_name) as (
    values
      ('Eletricista de Linha Morta','Alicate bomba d''água'),
      ('Eletricista de Linha Morta','Alicate universal'),
      ('Eletricista de Linha Morta','Bolsa de corda'),
      ('Eletricista de Linha Morta','Bolsa para EPI'),
      ('Eletricista de Linha Morta','Bolsa para manga e luva'),
      ('Eletricista de Linha Morta','Capa de capacete'),
      ('Eletricista de Linha Morta','Chave de fenda isolada'),
      ('Eletricista de Linha Morta','Chave inglesa 12'),
      ('Eletricista de Linha Morta','Chave inglesa 8'),
      ('Eletricista de Linha Morta','Chave Phillips isolada'),
      ('Eletricista de Linha Morta','Corda de linha de vida'),
      ('Eletricista de Linha Morta','Corda de serviço'),
      ('Eletricista de Linha Morta','Faca curva com bainha'),
      ('Eletricista de Linha Morta','Gancho de ancoragem'),
      ('Eletricista de Linha Morta','Kit ABS'),
      ('Eletricista de Linha Morta','Marreta'),
      ('Eletricista de Linha Morta','Porta-óculos'),
      ('Eletricista de Linha Viva','Alicate universal'),
      ('Eletricista de Linha Viva','Bolsa de lona para luvas e mangas'),
      ('Eletricista de Linha Viva','Bolsa de serviço'),
      ('Eletricista de Linha Viva','Bota de borracha'),
      ('Eletricista de Linha Viva','Chave boca fixa 6-32'),
      ('Eletricista de Linha Viva','Chave catraca 3'),
      ('Eletricista de Linha Viva','Chave combinada 1/2 isolada'),
      ('Eletricista de Linha Viva','Chave de fenda'),
      ('Eletricista de Linha Viva','Chave inglesa ajustável 12'),
      ('Eletricista de Linha Viva','Chave inglesa ajustável 8'),
      ('Eletricista de Linha Viva','Chave Phillips'),
      ('Eletricista de Linha Viva','Estojo para óculos'),
      ('Eletricista de Linha Viva','Faca curva'),
      ('Eletricista de Linha Viva','Luva isolante classe 4'),
      ('Eletricista de Linha Viva','Manga isolante classe 4'),
      ('Encarregado LM','Óculos de proteção'),
      ('Motorista operador de Munck','Bolsa para mangas e luvas'),
      ('Motorista operador de Munck','Luva isolante classe 4')
  ),
  active_settings as (
    select setting.organization_id,
           lpad(trim(setting.annex_number), 2, '0') as annex_number
    from public.organization_annex_settings as setting
    where setting.active
  ),
  available_materials as (
    select organization.id as organization_id,
           material.id,
           lower(btrim(regexp_replace(
             normalize(material.name, NFD),
             U&'[\0300-\036F]',
             '',
             'g'
           ))) as normalized_name
    from public.organizations as organization
    join public.materials as material
      on material.organization_id = organization.id
      and material.status = 'active'
    where exists (
      select 1
      from public.material_contract_annexes as association
      join active_settings as setting
        on setting.organization_id = association.organization_id
        and setting.annex_number = lpad(trim(association.annex_number), 2, '0')
      where association.organization_id = material.organization_id
        and association.material_id = material.id
    )
    or (
      not exists (
        select 1
        from public.material_contract_annexes as association
        where association.organization_id = material.organization_id
          and association.material_id = material.id
      )
      and (
        coalesce(
          substring(material.contract_item_code from '^A([0-9]{1,2})[-.]'),
          substring(material.contract_source from 'Anexo\s*(?:n[º°.]?\s*)?([0-9]{1,2})')
        ) is null
        or exists (
          select 1
          from active_settings as setting
          where setting.organization_id = material.organization_id
            and setting.annex_number = lpad(coalesce(
              substring(material.contract_item_code from '^A([0-9]{1,2})[-.]'),
              substring(material.contract_source from 'Anexo\s*(?:n[º°.]?\s*)?([0-9]{1,2})')
            ), 2, '0')
        )
      )
    )
  )
  select organization.id as organization_id,
         template.name as function_name,
         item.id as item_id,
         item.material_name
  from approved_missing as approved
  join public.function_templates as template
    on template.name = approved.function_name
  join public.organizations as organization
    on organization.id = template.organization_id
  join public.contract_scenarios as scenario
    on scenario.id = template.contract_scenario_id
    and scenario.organization_id = organization.id
  join public.function_template_items as item
    on item.template_id = template.id
    and item.organization_id = organization.id
    and item.material_name = approved.legacy_name
  where (
    substring(scenario.source_annex from '([0-9]{1,2})') is null
    or exists (
      select 1
      from active_settings as setting
      where setting.organization_id = organization.id
        and setting.annex_number = lpad(
          substring(scenario.source_annex from '([0-9]{1,2})'),
          2,
          '0'
        )
    )
  )
  and not exists (
    select 1
    from available_materials as material
    where material.organization_id = organization.id
      and (
        material.id = item.material_id
        or material.normalized_name = lower(btrim(regexp_replace(
          normalize(item.material_name, NFD),
          U&'[\0300-\036F]',
          '',
          'g'
        )))
      )
  );

  select count(*), count(distinct organization_id)
  into v_item_count, v_organization_count
  from pg_temp.function_template_items_to_remove;

  if v_item_count <> 175 or v_organization_count <> 5 then
    raise exception 'A lista de faltantes mudou desde o snapshot; exclusao cancelada.';
  end if;

  if exists (
    select 1
    from pg_temp.function_template_items_to_remove as target
    group by target.organization_id
    having count(*) <> 35
      or count(*) filter (where target.function_name = 'Eletricista de Linha Morta') <> 17
      or count(*) filter (where target.function_name = 'Eletricista de Linha Viva') <> 15
      or count(*) filter (where target.function_name = 'Encarregado LM') <> 1
      or count(*) filter (where target.function_name = 'Motorista operador de Munck') <> 2
  ) then
    raise exception 'A composicao dos faltantes mudou; exclusao cancelada.';
  end if;

  insert into private.contract_template_install_context (
    backend_pid,
    transaction_id,
    organization_id
  )
  select pg_catalog.pg_backend_pid(),
         pg_catalog.txid_current(),
         target.organization_id
  from (
    select distinct organization_id
    from pg_temp.function_template_items_to_remove
  ) as target;

  delete from public.function_template_items as item
  using pg_temp.function_template_items_to_remove as target
  where item.id = target.item_id
    and item.organization_id = target.organization_id;

  get diagnostics v_deleted_count = row_count;
  if v_deleted_count <> v_item_count then
    raise exception 'Foram excluidas % de % linhas; transacao cancelada.',
      v_deleted_count,
      v_item_count;
  end if;

  delete from private.contract_template_install_context as install_context
  where install_context.backend_pid = pg_catalog.pg_backend_pid()
    and install_context.transaction_id = pg_catalog.txid_current();
end;
$function$;