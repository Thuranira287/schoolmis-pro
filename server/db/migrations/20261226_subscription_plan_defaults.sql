-- Set initial Kenyan launch prices without overwriting prices configured by Super Admin.
UPDATE subscription_plan_prices
SET monthly_price_kes = CASE plan
  WHEN 'basic' THEN 1000
  WHEN 'premium' THEN 2000
  ELSE monthly_price_kes
END,
updated_at = now()
WHERE (plan = 'basic' AND monthly_price_kes IS NULL)
   OR (plan = 'premium' AND monthly_price_kes IS NULL);
