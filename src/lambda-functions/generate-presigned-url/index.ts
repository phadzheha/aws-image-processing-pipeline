import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda'
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb'
import { v4 as uuidv4 } from 'uuid'

const s3Client = new S3Client({})
const dynamoClient = new DynamoDBClient({})
const docClient = DynamoDBDocumentClient.from(dynamoClient)

const SOURCE_BUCKET_NAME = process.env.SOURCE_BUCKET_NAME!
const IMAGES_TABLE_NAME = process.env.IMAGES_TABLE_NAME!
const PROCESSING_STATUS_TABLE_NAME = process.env.PROCESSING_STATUS_TABLE_NAME!

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    console.log('Event:', JSON.stringify(event, null, 2))

    const body = event.body ? JSON.parse(event.body) : {}
    // AWS: звідки юзер має отримати contentType?
    const { fileName, contentType = 'image/jpeg' } = body

    if (!fileName) {
      return {
        statusCode: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
        body: JSON.stringify({
          error: 'fileName is required'
        })
      }
    }

    const imageId = uuidv4()
    const createdAt = new Date().toISOString()
    const objectKey = `${imageId}/${fileName}`

    const command = new PutObjectCommand({
      Bucket: SOURCE_BUCKET_NAME,
      Key: objectKey,
      ContentType: contentType
    })

    const presignedUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 }) 

    // AWS: ти робиш 2 таблиці в DynamoDB. Одна для зберігання інформації про зображення, а інша для зберігання статусу обробки
    // Чому не зробити одну таблицю?
    await docClient.send(
      new PutCommand({
        TableName: IMAGES_TABLE_NAME,
        Item: {
          ImageId: imageId,
          CreatedAt: createdAt,
          OriginalObjectKey: objectKey,
          ProcessedObjectKey: null
        }
      })
    )

    await docClient.send(
      new PutCommand({
        TableName: PROCESSING_STATUS_TABLE_NAME,
        Item: {
          ImageId: imageId,
          ProcessingStatus: 'Processing',
          CreatedAt: createdAt
        }
      })
    )

    console.log(`Generated presigned URL for ImageId: ${imageId}`)

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        imageId,
        uploadUrl: presignedUrl,
        expiresIn: 300
      })
    }
  } catch (error) {
    console.error('Error:', error)

    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        error: 'Internal server error'
      })
    }
  }
}
