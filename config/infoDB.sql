SELECT `ndx`, `name`, `score`, `created`
FROM `rg_pn_hallOfFame`
ORDER BY `ndx` DESC
LIMIT :limit
