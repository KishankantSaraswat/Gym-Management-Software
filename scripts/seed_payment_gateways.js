import { sequelize } from '../database/db.js';

async function seedGateways() {
  try {
    // 1. Insert Cashfree Provider
    const [cfProvider] = await sequelize.query(`
      INSERT INTO api_provider (name, display_name, status, created_at, updated_at)
      VALUES ('cashfree', 'Cashfree Payments', true, NOW(), NOW())
      ON CONFLICT (name) DO UPDATE SET display_name = EXCLUDED.display_name
      RETURNING id;
    `);
    const cfId = cfProvider[0].id;

    // 2. Insert Razorpay Provider
    const [rzProvider] = await sequelize.query(`
      INSERT INTO api_provider (name, display_name, status, created_at, updated_at)
      VALUES ('razorpay', 'Razorpay', true, NOW(), NOW())
      ON CONFLICT (name) DO UPDATE SET display_name = EXCLUDED.display_name
      RETURNING id;
    `);
    const rzId = rzProvider[0].id;

    // 3. Insert Cashfree payment_link config
    await sequelize.query(`
      INSERT INTO api_configuration (
        name, api_provider, api_for, api_url, api_method, headers_json, auth_type, body_type, body_content, request_timeout, status, created_at, updated_at
      ) VALUES (
        'Cashfree Create Payment Link',
        ${cfId},
        'payment_link',
        'https://sandbox.cashfree.com/pg/links',
        'POST',
        '{"Content-Type": "application/json", "x-client-id": "{{app_id}}", "x-client-secret": "{{api_secret}}", "x-api-version": "2023-08-01"}',
        'none',
        'json',
        '{"link_id": "{{order_no}}", "link_amount": "{{amount}}", "link_currency": "INR", "link_purpose": "{{product_name}}", "customer_details": {"customer_id": "{{customer_id}}", "customer_name": "{{customer_name}}", "customer_phone": "{{customer_phone}}", "customer_email": "{{customer_email}}"}, "link_meta": {"return_url": "{{return_url}}"}}',
        30,
        true,
        NOW(),
        NOW()
      );
    `);

    // 4. Insert Razorpay payment_link config
    await sequelize.query(`
      INSERT INTO api_configuration (
        name, api_provider, api_for, api_url, api_method, headers_json, auth_type, auth_basic_username, auth_basic_password, body_type, body_content, request_timeout, status, created_at, updated_at
      ) VALUES (
        'Razorpay Create Payment Link',
        ${rzId},
        'payment_link',
        'https://api.razorpay.com/v1/payment_links',
        'POST',
        '{"Content-Type": "application/json"}',
        'basic',
        '{{api_key}}',
        '{{api_secret}}',
        'json',
        '{"amount": "{{amount_in_paise}}", "currency": "INR", "accept_partial": false, "reference_id": "{{order_no}}", "description": "{{product_name}}", "customer": {"name": "{{customer_name}}", "contact": "{{customer_phone}}", "email": "{{customer_email}}"}, "notify": {"sms": false, "email": false}, "callback_url": "{{return_url}}", "callback_method": "get"}',
        30,
        true,
        NOW(),
        NOW()
      );
    `);

    // 5. Insert Razorpay test account
    const [rzAccount] = await sequelize.query(`
      INSERT INTO api_accounts (
        api_provider_id, name, api_key, api_secret, is_payment_account, status, created_at, updated_at
      ) VALUES (
        ${rzId},
        'Razorpay Test Merchant Account',
        'rzp_test_placeholder_key',
        'rzp_test_placeholder_secret',
        true,
        true,
        NOW(),
        NOW()
      ) RETURNING id;
    `);
    const rzAccId = rzAccount[0].id;

    // 6. Assign Razorpay account to Gym 2
    await sequelize.query(`
      INSERT INTO client_payment_gateway_mapping (
        gym_id, api_account_id, is_default, status, created_at, updated_at
      ) VALUES (
        2, ${rzAccId}, true, true, NOW(), NOW()
      ) ON CONFLICT (gym_id, api_account_id) DO UPDATE SET is_default = true;

      UPDATE gym_master SET payment_account_id = ${rzAccId} WHERE id = 2;
    `);

    console.log("Successfully seeded Cashfree and Razorpay configs and assigned to Gym 2!");
    process.exit(0);
  } catch (err) {
    console.error("Seed error:", err);
    process.exit(1);
  }
}

seedGateways();
